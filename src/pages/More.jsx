import React from 'react'
import HumanVerification from '../components/HumanVerification'
import CreatorAnalyticsPanel from '../components/CreatorAnalyticsPanel'
import AdminEcosystemPanel from '../components/AdminEcosystemPanel'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell, PageHead, SectionTitle } from '../components'
import { CHARACTERS, getLiveMcpInfo } from '../data'
import {
  getPublishedPersonas,
  savePublishedPersona,
  getUnclaimedLegacyDrafts,
  claimLegacyDraft,
  discardUnclaimedLegacyDraft,
  deletePersonaViaApi,
  findCharacterById,
  getApiPersonaItems,
  reactPersonaViaApi,
  migrateLegacyLocalDrafts,
  syncPersonasFromApi,
  PERSONAS_UPDATED_EVENT,
} from '../utils/customPersonas'
import {
  BONDS_UPDATED_EVENT,
  getAllUserBonds,
  getUserBond,
  getEffectiveBondSchema,
  deriveBondChemistry,
  syncAllBondsFromApi,
} from '../utils/userBonds'
import {
  AGENT_ACCESS_EVENT,
  copyPlainText,
  isAgentConnected,
  setAgentConnected,
  syncAgentStatusFromApi,
} from '../utils/shortCode'
import { getPrivateMemoryCharacters, PRIVATE_MEMORIES_EVENT, syncExpiringMemoriesFromApi } from '../utils/privateMemories'
import { ASSETS_UPDATED_EVENT, getUserPersonas, syncUserPersonasFromApi, createUserPersona, updateUserPersona, deleteUserPersona, setDefaultUserPersona, getLorebooks, syncLorebooksFromApi, createLorebook, updateLorebook, deleteLorebook, exportLorebookFromApi, getRulebooks, syncRulebooksFromApi, createRulebook, updateRulebook, deleteRulebook, validateRulebookViaApi, getStageTemplates, syncStageTemplatesFromApi, createStageTemplate, updateStageTemplate, deleteStageTemplate } from '../utils/assets'
import { buildStandaloneLorebookJson, downloadJsonFile } from '../utils/personaTools'
import { DEFAULT_GENERATION_HINTS, detectRuleConflicts } from '../utils/ruleConflict'
import {
  ACHIEVEMENTS_UPDATED_EVENT,
  getAllMergedAchievements,
  syncAchievementsFromApi,
} from '../utils/userAchievements'
import {
  API_BOOTSTRAP_EVENT,
  apiRequest,
  announceSessionChange,
  captureSessionSnapshot,
  isSessionSnapshotActive,
  clearSessionToken,
  buildSessionSnapshotForToken,
  sessionCacheKey,
  writeJsonCache,
  clearUserSessionCaches,
  getCurrentUser,
  getSessionKey,
  getSessionToken,
  SESSION_CHANGED_EVENT,
  SESSION_TOKEN_KEY,
  PENDING_LOGOUT_KEY,
  USER_INFO_KEY,
  cacheCurrentUser,
  hasUserId,
  getSessionTag,
  isPendingLogout,
  setPendingLogout,
  isBackendOnline,
  LIVE_MCP_UPDATED_EVENT,
  setSessionToken,
  writeLiveMcpInfo,
} from '../utils/apiClient'
import SharePosterModal from '../components/SharePosterModal'
import AppIcon from '../icons/AppIcon'
import { COLLECTIONS_UPDATED_EVENT, getCollections, syncCollectionsFromApi, createCollection, updateCollection, deleteCollection, addPersonaToCollection, removePersonaFromCollection } from '../utils/collections'
import { notify } from '../components/AppFeedbackContext'
export { default as Workshop } from './WorkshopPage'

const ASSET_CONFIG = {
  userPersonas: { label: '身份牌', get: getUserPersonas, sync: syncUserPersonasFromApi, create: createUserPersona, update: updateUserPersona, remove: deleteUserPersona, fields: ['name', 'callName', 'gender', 'pronouns', 'bio', 'relationshipPreferences'] },
  lorebooks: { label: '世界书', get: getLorebooks, sync: syncLorebooksFromApi, create: createLorebook, update: updateLorebook, remove: deleteLorebook, fields: ['title', 'description', 'visibility'] },
  rulebooks: { label: '规则书', get: getRulebooks, sync: syncRulebooksFromApi, create: createRulebook, update: updateRulebook, remove: deleteRulebook, fields: ['title', 'description', 'visibility'] },
  stageTemplates: { label: '舞台模板', get: getStageTemplates, sync: syncStageTemplatesFromApi, create: createStageTemplate, update: updateStageTemplate, remove: deleteStageTemplate, fields: ['title', 'worldview', 'subScene', 'description', 'visibility', 'props', 'languageRule'] },
}
const ASSET_LABELS = { name: '名称', title: '标题', callName: '称呼', gender: '性别', pronouns: '代词', bio: '个人简介', relationshipPreferences: '关系偏好（逗号分隔）', description: '简介', visibility: '可见度', worldview: '世界观', subScene: '子场景', props: '道具清单（逗号分隔）', languageRule: '语言规则', keywords: '关键词（逗号分隔）', content: '内容', enabled: '启用', priority: '优先级', triggerCondition: '触发说明', min: '最小值', max: '最大值', thresholds: '分段阈值（每行如 0~30:保持克制）', operator: '组合方式', conditions: '条件（逗号或分号分隔）', instruction: '执行指令', temperature: '温度', topP: 'Top P', replyLength: '回复长度', burstMode: '连发模式', notes: '备注' }
const splitValues = value => String(value || '').split(/[,，;；]/).map(part => part.trim()).filter(Boolean)
const thresholdText = value => Array.isArray(value) ? value.map(part => `${part.min}~${part.max}:${part.instruction || ''}`).join('\n') : String(value || '')
const parseThresholds = value => String(value || '').split(/\n/).map(line => line.trim()).filter(Boolean).map(line => {
  const match = line.match(/^(-?\d+(?:\.\d+)?)\s*[~～-]\s*(-?\d+(?:\.\d+)?)\s*[:：]\s*(.+)$/)
  if (!match) throw new Error(`分段阈值格式错误：${line}`)
  return { min: Number(match[1]), max: Number(match[2]), instruction: match[3].trim() }
})
const prepareAsset = (kind, draft) => {
  const { id, createdAt, updatedAt, props, languageRule, ...payload } = draft
  if (kind === 'userPersonas') payload.relationshipPreferences = splitValues(payload.relationshipPreferences)
  if (kind === 'stageTemplates') payload.content = { ...payload.content, props: splitValues(props), languageRule: languageRule || '' }
  if (kind === 'lorebooks') payload.entries = (payload.entries || []).map(({ id: entryId, lorebookId, createdAt: entryCreated, updatedAt: entryUpdated, ...entry }) => ({ ...entry, keywords: splitValues(entry.keywords), triggerCondition: entry.triggerCondition ? { note: String(entry.triggerCondition).trim() } : {} }))
  if (kind === 'rulebooks') payload.rules = { meters: (payload.rules?.meters || []).map(meter => ({ ...meter, thresholds: parseThresholds(meter.thresholds) })), compositeRules: (payload.rules?.compositeRules || []).map(rule => ({ ...rule, conditions: splitValues(rule.conditions) })) }
  return payload
}
function AssetCenter() {
  const [kind, setKind] = React.useState('userPersonas')
  const [revision, setRevision] = React.useState(0)
  const [editing, setEditing] = React.useState(null)
  const [draft, setDraft] = React.useState({})
  const [busy, setBusy] = React.useState(false)
  const [validation, setValidation] = React.useState(null)
  React.useEffect(() => { const sync = () => setRevision(v => v + 1); window.addEventListener(ASSETS_UPDATED_EVENT, sync); Promise.allSettled(Object.values(ASSET_CONFIG).map(config => config.sync())).then(sync); return () => window.removeEventListener(ASSETS_UPDATED_EVENT, sync) }, [])
  const config = ASSET_CONFIG[kind]
  const items = React.useMemo(() => config.get(), [kind, revision])
  const change = (field, value) => setDraft(prev => ({ ...prev, [field]: value }))
  const begin = item => {
    const next = item ? structuredClone(item) : { [kind === 'userPersonas' ? 'name' : 'title']: '', visibility: 'private', entries: [], rules: { meters: [], compositeRules: [] }, generationHints: { ...DEFAULT_GENERATION_HINTS }, content: { props: [], languageRule: '', knownClues: [] } }
    if (kind === 'userPersonas') next.relationshipPreferences = (next.relationshipPreferences || []).join(', ')
    if (kind === 'stageTemplates') { next.props = (next.content?.props || []).join(', '); next.languageRule = next.content?.languageRule || '' }
    if (kind === 'lorebooks') next.entries = (next.entries || []).map(entry => ({ ...entry, triggerCondition: entry.triggerCondition?.note ?? (typeof entry.triggerCondition === 'string' ? entry.triggerCondition : '') }))
    if (kind === 'rulebooks') next.rules = { meters: (next.rules?.meters || []).map(meter => ({ ...meter, thresholds: thresholdText(meter.thresholds) })), compositeRules: (next.rules?.compositeRules || []).map(rule => ({ ...rule, conditions: (rule.conditions || []).join(', ') })) }
    setEditing(item?.id || 'new'); setDraft(next); setValidation(null)
  }
  const save = async () => {
    if (!(kind === 'userPersonas' ? draft.name : draft.title)?.trim()) return notify({ kind: 'error', message: '请填写名称或标题' })
    setBusy(true)
    try { const payload = prepareAsset(kind, draft); if (editing === 'new') await config.create(payload); else await config.update(editing, payload); setEditing(null); setRevision(v => v + 1); notify({ kind: 'success', message: '资产已保存' }) } catch (error) { notify({ kind: 'error', message: error.message }) } finally { setBusy(false) }
  }
  const remove = async item => { if (!window.confirm(`删除「${item.title || item.name}」？`)) return; setBusy(true); try { await config.remove(item.id); setRevision(v => v + 1); notify({ kind: 'success', message: '资产已删除' }) } catch (error) { notify({ kind: 'error', message: error.message }) } finally { setBusy(false) } }
  const exportBook = async item => { const filename = `${item.title || item.name || '世界书'}.json`; try { downloadJsonFile(filename, await exportLorebookFromApi(item.id)) } catch { downloadJsonFile(filename, buildStandaloneLorebookJson(item)) } }
  const setDefault = async item => { setBusy(true); try { await setDefaultUserPersona(item.id); setRevision(v => v + 1); notify({ kind: 'success', message: '已设为默认身份牌' }) } catch (error) { notify({ kind: 'error', message: error.message }) } finally { setBusy(false) } }
  const input = 'min-h-[44px] w-full min-w-0 rounded-xl border border-black/10 bg-white px-3 text-sm'
  const button = 'min-h-[44px] rounded-xl bg-[#f0eefa] px-3 text-sm font-bold text-[#6a4bd0] disabled:opacity-50'
  const updateArray = (field, index, value, parent = null) => setDraft(prev => parent ? ({ ...prev, [parent]: { ...prev[parent], [field]: (prev[parent]?.[field] || []).map((item, i) => i === index ? value : item) } }) : ({ ...prev, [field]: (prev[field] || []).map((item, i) => i === index ? value : item) }))
  const listEditor = (field, list, parent, defaults, fields) => <div className="space-y-2"><div className="font-bold">{field === 'entries' ? '世界书条目' : field === 'meters' ? '指标与阈值' : '组合规则'}</div>{list.map((item, index) => <div key={index} className="space-y-2 rounded-xl border bg-white p-2"><div className="grid gap-2 sm:grid-cols-2">{fields.map(key => <label key={key} className="min-w-0 text-xs">{ASSET_LABELS[key]}{key === 'enabled' ? <input className="ml-2 min-h-[44px]" type="checkbox" checked={item[key] !== false} onChange={e => updateArray(field, index, { ...item, [key]: e.target.checked }, parent)} /> : key === 'operator' ? <select className={input} value={item[key] || 'AND'} onChange={e => updateArray(field, index, { ...item, [key]: e.target.value }, parent)}><option value="AND">且（AND）</option><option value="OR">或（OR）</option></select> : key === 'thresholds' ? <textarea className={input} rows={3} value={item[key] || ''} onChange={e => updateArray(field, index, { ...item, [key]: e.target.value }, parent)} /> : <input className={input} type={['priority', 'min', 'max'].includes(key) ? 'number' : 'text'} value={Array.isArray(item[key]) ? item[key].join(', ') : item[key] ?? ''} onChange={e => updateArray(field, index, { ...item, [key]: ['keywords', 'conditions'].includes(key) ? e.target.value : ['priority', 'min', 'max'].includes(key) ? Number(e.target.value) : e.target.value }, parent)} />}</label>)}</div><button type="button" className={button} onClick={() => setDraft(prev => parent ? { ...prev, [parent]: { ...prev[parent], [field]: prev[parent][field].filter((_, i) => i !== index) } } : { ...prev, [field]: prev[field].filter((_, i) => i !== index) })}>删除此项</button></div>)}<button type="button" className={button} onClick={() => setDraft(prev => parent ? { ...prev, [parent]: { ...prev[parent], [field]: [...(prev[parent]?.[field] || []), defaults] } } : { ...prev, [field]: [...(prev[field] || []), defaults] })}>新增一项</button></div>
  const results = kind === 'rulebooks' && editing ? (() => { try { return detectRuleConflicts({ rulebooks: [prepareAsset(kind, draft)] }) } catch (error) { return { errors: [error.message], warnings: [] } } })() : null
  const resultList = (result, title) => <div className="min-w-0 text-sm"><p className="font-bold">{title}</p>{result?.errors?.length || result?.warnings?.length ? <><ul className="list-disc pl-5 text-red-700">{result.errors?.map((message, i) => <li key={i} className="break-words">错误：{message}</li>)}</ul><ul className="list-disc pl-5 text-amber-800">{result.warnings?.map((message, i) => <li key={i} className="break-words">提醒：{message}</li>)}</ul></> : <p>未检测到规则冲突</p>}</div>
  return <section id="mine-panel-assets" role="tabpanel" className="mb-8 rounded-3xl border border-black/5 bg-white p-4 md:p-6"><h2 className="text-xl font-black text-[#6a4bd0]">我的资产</h2><div role="tablist" aria-label="资产类型" className="mt-3 flex gap-2 overflow-x-auto">{Object.entries(ASSET_CONFIG).map(([key, item], index, all) => <button key={key} id={`asset-tab-${key}`} role="tab" aria-selected={kind === key} aria-controls={`asset-panel-${key}`} tabIndex={kind === key ? 0 : -1} className={button} onClick={() => { setKind(key); setEditing(null) }} onKeyDown={e => { const i = e.key === 'ArrowRight' ? (index + 1) % all.length : e.key === 'ArrowLeft' ? (index - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1; if (i >= 0) { e.preventDefault(); setKind(all[i][0]); setEditing(null); e.currentTarget.parentElement.children[i]?.focus() } }}>{item.label}</button>)}</div><div role="tabpanel" id={`asset-panel-${kind}`} aria-labelledby={`asset-tab-${kind}`}><div className="mt-4 flex justify-end"><button className={button} onClick={() => begin(null)}>新增{config.label}</button></div><div className="mt-3 space-y-3">{items.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#f0eefa] p-3"><div className="min-w-0"><div className="break-words font-bold">{item.title || item.name}</div>{item.auditStatus && item.auditStatus !== 'approved' && <span className="mr-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">审核状态：{({ pending_review: '待审核', rejected: '已驳回', takedown: '已下架' })[item.auditStatus] || item.auditStatus}</span>}{item.sourceAuthorName && <span className="inline-block rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-900">来自市场 · 原作者：{item.sourceAuthorName}</span>}<div className="text-xs text-obsidian/55">{kind === 'userPersonas' ? '仅本人可见' : (({ public: '公开', unlisted: '仅链接可见', private: '私有' })[item.visibility] || '私有')}{item.isDefault ? ' · 默认' : ''}</div></div><div className="flex flex-wrap gap-2"><button className={button} onClick={() => begin(item)}>编辑</button>{kind === 'userPersonas' && <button className={button} disabled={busy} onClick={() => setDefault(item)}>设为默认</button>}{kind === 'lorebooks' && <><button className={button} disabled={busy} onClick={async () => { setBusy(true); try { await config.update(item.id, { visibility: item.visibility === 'public' ? 'private' : 'public' }); setRevision(v => v + 1); notify({ kind: 'success', message: '可见度已更新' }) } catch (error) { notify({ kind: 'error', message: error.message }) } finally { setBusy(false) } }}>切换可见度</button><button className={button} onClick={() => exportBook(item)}>导出 JSON</button></>}<button className={button} disabled={busy} onClick={() => remove(item)}>删除</button></div></div>)}</div>{editing && <div className="mt-4 space-y-3 rounded-2xl border p-4"><h3 className="font-bold">{editing === 'new' ? '新增' : '编辑'}{config.label}</h3><div className="grid gap-3 sm:grid-cols-2">{config.fields.map(key => <label key={key} className="min-w-0 text-xs">{ASSET_LABELS[key]}{key === 'visibility' ? <select className={input} value={draft.visibility || 'private'} onChange={e => change(key, e.target.value)}><option value="private">私有</option><option value="unlisted">仅链接可见</option><option value="public">公开</option></select> : <input className={input} value={draft[key] ?? ''} onChange={e => change(key, e.target.value)} />}</label>)}</div>{kind === 'lorebooks' && listEditor('entries', draft.entries || [], null, { title: '', keywords: '', content: '', enabled: true, priority: 0, triggerCondition: '' }, ['title', 'keywords', 'content', 'enabled', 'priority', 'triggerCondition'])}{kind === 'rulebooks' && <><div className="grid gap-2 sm:grid-cols-2">{Object.entries({ ...DEFAULT_GENERATION_HINTS, ...draft.generationHints }).map(([key, value]) => <label key={key} className="min-w-0 text-xs">{ASSET_LABELS[key]}<input className={input} type={['temperature', 'topP'].includes(key) ? 'number' : 'text'} min={key === 'temperature' || key === 'topP' ? 0 : undefined} max={key === 'temperature' ? 2 : key === 'topP' ? 1 : undefined} step={['temperature', 'topP'].includes(key) ? 0.05 : undefined} value={value ?? ''} onChange={e => setDraft(prev => ({ ...prev, generationHints: { ...prev.generationHints, [key]: ['temperature', 'topP'].includes(key) ? Number(e.target.value) : e.target.value } }))} /></label>)}</div>{listEditor('meters', draft.rules?.meters || [], 'rules', { name: '', min: 0, max: 100, thresholds: '' }, ['name', 'min', 'max', 'thresholds'])}{listEditor('compositeRules', draft.rules?.compositeRules || [], 'rules', { name: '', operator: 'AND', conditions: '', instruction: '' }, ['name', 'operator', 'conditions', 'instruction'])}{resultList(results, '本地冲突检查')}<button className={button} onClick={async () => { try { setValidation(await validateRulebookViaApi(prepareAsset(kind, draft))) } catch (error) { notify({ kind: 'error', message: error.message }) } }}>服务端校验</button>{validation && resultList(validation, '服务端校验结果')}</>}<div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={save}>保存</button><button className={button} onClick={() => setEditing(null)}>取消</button></div></div>}</div></section>
}

/* ---------------- 我的 ---------------- */

/** 投稿审核状态徽标：待审核 / 已上架 / 已驳回 / 已下架 */
function AuditBadge({ status, reason }) {
  if (!status || status === 'approved') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/70 shrink-0">
        已上架
      </span>
    )
  }
  if (status === 'pending_review') {
    return (
      <span
        className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/70 shrink-0"
        title={reason || '等待运营审核'}
      >
        待审核
      </span>
    )
  }
  if (status === 'rejected') {
    return (
      <span
        className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200/70 shrink-0"
        title={reason || '审核未通过'}
      >
        已驳回
      </span>
    )
  }
  return (
    <span
      className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface text-obsidian/55 border border-black/[0.08] shrink-0"
      title={reason || '已下架'}
    >
      已下架
    </span>
  )
}

export function Mine() {
  const [searchParams, setSearchParams] = useSearchParams()
  const sections = ['overview', 'submissions', 'assets', 'favorites', 'achievements', 'memories', 'settings']
  const [section, setSection] = React.useState(() => sections.includes(searchParams.get('section')) ? searchParams.get('section') : 'overview')
  const selectSection = next => { setSection(next); setSearchParams({ section: next }) }
  React.useEffect(() => {
    const param = searchParams.get('section')
    if (param && sections.includes(param) && param !== section) setSection(param)
  }, [searchParams])
  const [showToken, setShowToken] = React.useState(false)
  const [copiedField, setCopiedField] = React.useState('')
  const [myPersonas, setMyPersonas] = React.useState(() => getPublishedPersonas())
  const [collections, setCollections] = React.useState(getCollections)
  const [selectedCollection, setSelectedCollection] = React.useState('')
  const [visibilityBusy, setVisibilityBusy] = React.useState('')
  const [personaRevision, setPersonaRevision] = React.useState(0)
  const [unclaimedDrafts, setUnclaimedDrafts] = React.useState(getUnclaimedLegacyDrafts)
  const [draftRecoveryDismissed, setDraftRecoveryDismissed] = React.useState(false)
  const [draftRecoveryError, setDraftRecoveryError] = React.useState('')
  const [bondRevision, setBondRevision] = React.useState(0)
  const [achievementRevision, setAchievementRevision] = React.useState(0)
  const [memoryRevision, setMemoryRevision] = React.useState(0)
  const [agentConnected, setAgentConnectedState] = React.useState(() => isAgentConnected())
  const [showAllClues, setShowAllClues] = React.useState(false)
  const [posterState, setPosterState] = React.useState(null)
  const [liveMcp, setLiveMcp] = React.useState(() => getLiveMcpInfo())
  const [currentUser, setCurrentUser] = React.useState(() => getCurrentUser())
  const [online, setOnline] = React.useState(() => isBackendOnline())
  const [expiringMemories, setExpiringMemories] = React.useState([])
  React.useEffect(() => { let active = true; syncExpiringMemoriesFromApi(7, [...myPersonas, ...CHARACTERS]).then(items => { if (active) setExpiringMemories(Array.isArray(items) ? items : []) }).catch(() => {}); return () => { active = false } }, [myPersonas, memoryRevision])

  // 登录 / 注册 / 找回密码抽屉
  const [showAuthDrawer, setShowAuthDrawer] = React.useState(false)
  const [authMode, setAuthMode] = React.useState('login')
  const [authEmail, setAuthEmail] = React.useState('')
  const [authCode, setAuthCode] = React.useState('')
  const [authPassword, setAuthPassword] = React.useState('')
  const [authNickname, setAuthNickname] = React.useState('')
  const [authHint, setAuthHint] = React.useState('')
  const [authError, setAuthError] = React.useState('')
  const [authBusy, setAuthBusy] = React.useState(false)
  const [authTurnstileToken, setAuthTurnstileToken] = React.useState('')
  const [authChallengeKey, setAuthChallengeKey] = React.useState(0)

  // 社媒署名表单
  const [socialLinks, setSocialLinks] = React.useState(() => currentUser?.socialLinks || {})
  const [socialSaving, setSocialSaving] = React.useState(false)
  const [socialHint, setSocialHint] = React.useState('')

  const userIdRef = React.useRef(currentUser?.id ?? null)
  const renderedSessionKey = getSessionKey()
  const openPoster = snapshot => {
    if (renderedSessionKey === getSessionKey()) {
      setPosterState({ ...snapshot, sessionKey: renderedSessionKey })
    }
  }

  const applyUser = React.useCallback((user, sessionKey) => {
    const isCurrent = () => typeof sessionKey === 'string'
      ? sessionKey === getSessionKey()
      : isSessionSnapshotActive(sessionKey)
    if (!isCurrent() || (user && !cacheCurrentUser(user, sessionKey))) return false
    const nextPersonas = getPublishedPersonas()
    if (!isCurrent()) return false
    const id = user?.id ?? null
    if (userIdRef.current !== id) setPosterState(null)
    userIdRef.current = id
    setCurrentUser(user)
    setSocialLinks(user?.socialLinks || {})
    setMyPersonas(nextPersonas)
    setPersonaRevision(v => v + 1)
    setSocialHint('')
    return true
  }, [])

  // Token 轮换
  const [rotateResult, setRotateResult] = React.useState(null)
  const [rotateBusy, setRotateBusy] = React.useState(false)

  React.useEffect(() => {
    const sync = () => {
      setMyPersonas(getPublishedPersonas())
      setUnclaimedDrafts(getUnclaimedLegacyDrafts())
      setPersonaRevision(v => v + 1)
    }
    const syncBonds = () => setBondRevision(v => v + 1)
    const syncAchievements = () => setAchievementRevision(v => v + 1)
    const syncMemories = () => setMemoryRevision(v => v + 1)
    const syncUser = e => {
      if (e?.detail?.user) applyUser(e.detail.user, e.detail.sessionKey)
    }
    const syncSession = () => {
      const user = getCurrentUser()
      userIdRef.current = user?.id ?? null
      setPosterState(null)
      setDraftRecoveryDismissed(false)
      setDraftRecoveryError('')
      setRotateResult(null)
      setShowToken(false)
      setLiveMcp(getLiveMcpInfo())
      setCurrentUser(user)
      setSocialLinks(user?.socialLinks || {})
      sync()
    }
    const syncStoredSession = e => {
      if ([SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY, USER_INFO_KEY, null].includes(e.key) || e.key?.startsWith(`${USER_INFO_KEY}:`)) syncSession()
    }
    const syncAgent = () => {
      setAgentConnectedState(isAgentConnected())
      setLiveMcp(getLiveMcpInfo())
    }
    window.addEventListener(PERSONAS_UPDATED_EVENT, sync)
    window.addEventListener(BONDS_UPDATED_EVENT, syncBonds)
    window.addEventListener(ACHIEVEMENTS_UPDATED_EVENT, syncAchievements)
    window.addEventListener(PRIVATE_MEMORIES_EVENT, syncMemories)
    window.addEventListener(AGENT_ACCESS_EVENT, syncAgent)
    window.addEventListener(LIVE_MCP_UPDATED_EVENT, syncAgent)
    window.addEventListener(API_BOOTSTRAP_EVENT, syncUser)
    window.addEventListener(SESSION_CHANGED_EVENT, syncSession)
    window.addEventListener('storage', syncStoredSession)
    window.addEventListener('storage', sync)
    window.addEventListener('storage', syncBonds)
    window.addEventListener('storage', syncAchievements)
    window.addEventListener('storage', syncMemories)
    window.addEventListener('storage', syncAgent)
    return () => {
      window.removeEventListener(PERSONAS_UPDATED_EVENT, sync)
      window.removeEventListener(BONDS_UPDATED_EVENT, syncBonds)
      window.removeEventListener(ACHIEVEMENTS_UPDATED_EVENT, syncAchievements)
      window.removeEventListener(PRIVATE_MEMORIES_EVENT, syncMemories)
      window.removeEventListener(AGENT_ACCESS_EVENT, syncAgent)
      window.removeEventListener(LIVE_MCP_UPDATED_EVENT, syncAgent)
      window.removeEventListener(API_BOOTSTRAP_EVENT, syncUser)
      window.removeEventListener(SESSION_CHANGED_EVENT, syncSession)
      window.removeEventListener('storage', syncStoredSession)
      window.removeEventListener('storage', sync)
      window.removeEventListener('storage', syncBonds)
      window.removeEventListener('storage', syncAchievements)
      window.removeEventListener('storage', syncMemories)
      window.removeEventListener('storage', syncAgent)
    }
  }, [applyUser])

  // 挂载时拉取服务端数据
  React.useEffect(() => {
    let cancelled = false
    const sessionSnap = captureSessionSnapshot()
    const isCurrent = () => !cancelled && isSessionSnapshotActive(sessionSnap)
    const safe = p =>
      Promise.resolve(p)
        .then(() => {
          if (!isCurrent()) return
          setMyPersonas(getPublishedPersonas())
          setPersonaRevision(v => v + 1)
          setBondRevision(v => v + 1)
          setAchievementRevision(v => v + 1)
          setLiveMcp(getLiveMcpInfo())
          setOnline(isBackendOnline())
        })
        .catch(() => {})

    safe(apiRequest('/api/me', { sessionSnapshot: sessionSnap }).then(res => {
      if (isCurrent() && hasUserId(res?.user)) applyUser(res.user, sessionSnap)
    }).catch(() => null))
    safe(apiRequest('/api/me/mcp', { sessionSnapshot: sessionSnap }).then(res => {
      if (isCurrent() && res?.httpEndpoint) {
        writeLiveMcpInfo({
          endpoint: res.endpoint,
          sseEndpoint: res.sseEndpoint,
          httpEndpoint: res.httpEndpoint,
          tokenMasked: res.tokenMasked,
          tokenFull: res.tokenFullPreview || '',
        }, sessionSnap)
      }
      return res
    }).catch(() => null))
    safe(syncPersonasFromApi())
    safe(syncAllBondsFromApi())
    safe(syncAchievementsFromApi())
    safe(syncAgentStatusFromApi())
    return () => {
      cancelled = true
    }
  }, [applyUser])

  const evolvedBonds = React.useMemo(() => {
    const store = getAllUserBonds()
    const pool = [...myPersonas, ...CHARACTERS]
    return Object.entries(store)
      .filter(([, rec]) => (rec?.turnCount || 0) > 0)
      .map(([personaId]) => {
        const char = pool.find(item => item.id === personaId)
        if (!char) return null
        const bond = getUserBond(char)
        const schema = getEffectiveBondSchema(char)
        const activeValues =
          char.groupCast?.length > 0 && bond?.memberMetrics?.[char.groupCast[0].name]
            ? bond.memberMetrics[char.groupCast[0].name]
            : bond?.metrics || {}
        const chemistry = deriveBondChemistry(activeValues, char.scale)
        return { char, bond, schema, activeValues, chemistry }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.bond?.updatedAt || '').localeCompare(String(a.bond?.updatedAt || '')))
  }, [myPersonas, bondRevision])

  const allAchievements = React.useMemo(
    () => getAllMergedAchievements(myPersonas),
    [myPersonas, achievementRevision]
  )
  const unlockedAchs = allAchievements.filter(a => a.unlocked)
  const lockedAchs = allAchievements.filter(a => !a.unlocked)

  /** 最近聊过：优先按真实 evolvedBonds / 同步后的 user_bonds 排序 */
  const recentChats = React.useMemo(() => {
    const store = getAllUserBonds()
    const pool = [...myPersonas, ...CHARACTERS]
    return Object.entries(store)
      .map(([personaId, record]) => {
        const char = pool.find(item => item.id === personaId)
        if (!char) return null
        return { char, bond: record }
      })
      .filter(Boolean)
      .filter(item => (item.bond?.turnCount || 0) > 0 || (item.bond?.eventLogs || []).length > 0)
      .sort((a, b) => String(b.bond?.updatedAt || '').localeCompare(String(a.bond?.updatedAt || '')))
      .slice(0, 4)
  }, [myPersonas, bondRevision])

  const privateMemoryChars = React.useMemo(
    () => getPrivateMemoryCharacters([...myPersonas, ...CHARACTERS]),
    [myPersonas, bondRevision, memoryRevision]
  )

  const favoritePersonas = React.useMemo(() => {
    const apiItems = getApiPersonaItems()
    const apiById = new Map(apiItems.filter(item => item?.id).map(item => [item.id, item]))
    const mineById = new Map(myPersonas.filter(item => item?.id).map(item => [item.id, item]))
    const baseById = new Map(CHARACTERS.filter(item => item?.id).map(item => [item.id, item]))
    const orderedIds = []
    const seen = new Set()
    for (const item of [...apiItems, ...myPersonas, ...CHARACTERS]) {
      if (!item?.id || seen.has(item.id)) continue
      seen.add(item.id)
      orderedIds.push(item.id)
    }

    return orderedIds
      .map(id => {
        const apiItem = apiById.get(id)
        const mineItem = mineById.get(id)
        const baseItem = baseById.get(id)
        const isSaved = apiItem && apiItem.savedByMe !== undefined
          ? Boolean(apiItem.savedByMe)
          : mineItem && mineItem.savedByMe !== undefined
          ? Boolean(mineItem.savedByMe)
          : Boolean(baseItem?.savedByMe)
        if (!isSaved) return null
        const hydrated = findCharacterById(id) || (!apiItem?.isReactionStub ? apiItem : null) || mineItem || baseItem
        if (!hydrated) return null
        return {
          ...hydrated,
          savedByMe: true,
          savesCount: Number(apiItem?.savesCount ?? mineItem?.savesCount ?? hydrated.savesCount ?? 0),
        }
      })
      .filter(Boolean)
  }, [myPersonas, personaRevision])

  React.useEffect(() => {
    let active = true
    const load = () => {
      const key = getSessionKey()
      setCollections(getCollections())
      if (getSessionToken()) syncCollectionsFromApi().then(items => {
        if (active && key === getSessionKey()) setCollections(items)
      }).catch(err => notify({ kind: 'error', message: err?.message || '同步收藏夹失败' }))
    }
    const localUpdate = () => setCollections(getCollections())
    load()
    window.addEventListener(COLLECTIONS_UPDATED_EVENT, localUpdate)
    window.addEventListener(SESSION_CHANGED_EVENT, load)
    return () => { active = false; window.removeEventListener(COLLECTIONS_UPDATED_EVENT, localUpdate); window.removeEventListener(SESSION_CHANGED_EVENT, load) }
  }, [])
  const manageCollection = async action => {
    const selected = collections.find(item => item.id === selectedCollection)
    if (action !== 'create' && !selected) return
    if (action === 'delete' && !window.confirm(`确认删除「${selected.name}」？`)) return
    let input
    if (action !== 'delete') {
      const name = window.prompt(action === 'create' ? '收藏夹名称（1-24 字）' : '重命名收藏夹', selected?.name || '')
      if (name === null) return
      if (name.trim().length < 1 || name.trim().length > 24) return notify({ kind: 'error', message: '名称需为 1-24 字' })
      const moodTag = window.prompt('氛围标签（可选）', selected?.moodTag || '')
      if (moodTag === null) return
      const description = window.prompt('简介（可选）', selected?.description || '')
      if (description === null) return
      input = { name: name.trim(), moodTag: moodTag.trim(), description: description.trim() }
    }
    try {
      if (action === 'create') { const item = await createCollection(input); if (item) setSelectedCollection(item.id) }
      if (action === 'edit') await updateCollection(selected.id, input)
      if (action === 'delete') { await deleteCollection(selected.id); setSelectedCollection('') }
      setCollections(getCollections())
      notify({ kind: 'success', message: action === 'delete' ? '收藏夹已删除' : '收藏夹已保存' })
    } catch (err) { notify({ kind: 'error', message: err?.message || '收藏夹操作失败' }) }
  }
  const toggleCollectionPersona = async (collection, persona, add) => {
    try {
      if (add) await addPersonaToCollection(collection.id, persona.id)
      else await removePersonaFromCollection(collection.id, persona.id)
      setCollections(getCollections())
      notify({ kind: 'success', message: add ? '已加入收藏夹' : '已移出收藏夹' })
    } catch (err) { notify({ kind: 'error', message: err?.message || '操作失败' }) }
  }
  const changeVisibility = async (persona, visibility) => {
    if (visibilityBusy || visibility === (persona.visibility || 'public')) return
    setVisibilityBusy(persona.id)
    try {
      if (persona.auditStatus !== 'local_only' && getSessionToken() && online) {
        await apiRequest(`/api/personas/${persona.id}/visibility`, { method: 'PATCH', body: { visibility } })
        await syncPersonasFromApi()
        setMyPersonas(getPublishedPersonas())
      } else {
        if (!savePublishedPersona({ ...persona, visibility })) throw new Error('本地保存失败')
        setMyPersonas(getPublishedPersonas())
      }
      notify({ kind: 'success', message: '可见度已更新' })
    } catch (err) { notify({ kind: 'error', message: err?.message || '可见度更新失败' }) }
    finally { setVisibilityBusy('') }
  }
  const copyPersonaLink = async persona => {
    try { await navigator.clipboard.writeText(`${window.location.origin}/app/char/${persona.id}`); notify({ kind: 'success', message: '分享链接已复制' }) }
    catch { notify({ kind: 'error', message: '复制失败，请手动复制地址栏链接' }) }
  }

  const handleUnsaveFavorite = async persona => {
    if (!persona?.id) return
    try {
      await reactPersonaViaApi(persona.id, 'save', false, persona)
      await syncCollectionsFromApi().catch(() => {})
    } catch {
      // reactPersonaViaApi handles offline fallback and state event dispatch
    }
  }

  const firstUnlockedByChar = React.useMemo(() => {
    const map = {}
    unlockedAchs.forEach(a => {
      if (a.charId && !map[a.charId]) map[a.charId] = a
    })
    return map
  }, [unlockedAchs])

  const openBondPoster = ({ char, bond, schema, achievement }) => {
    const memberName = char.groupCast?.[0]?.name || ''
    openPoster({
      initialTemplate: 'bond',
      character: char,
      bond,
      schema,
      activeMemberName: memberName,
      achievement: achievement || firstUnlockedByChar[char.id] || null,
    })
  }

  const copyVal = async (key, text) => {
    let ok = false
    try {
      ok = await copyPlainText(text)
    } catch {
      ok = false
    }
    if (ok) {
      setCopiedField(key)
      setTimeout(() => setCopiedField(''), 1800)
    }
  }

  /* ---------------- 登录 / 注册 / 找回密码 ---------------- */

  const resetAuthState = () => {
    setAuthHint('')
    setAuthError('')
    setAuthCode('')
    setAuthPassword('')
    setAuthTurnstileToken('')
    setAuthChallengeKey(v => v + 1)
  }

  const switchAuthMode = mode => {
    setAuthMode(mode)
    resetAuthState()
  }

  const requestEmailCode = async () => {
    setAuthHint('')
    setAuthError('')
    if (!authEmail.trim()) {
      setAuthError('请先填写邮箱')
      return
    }
    setAuthBusy(true)
    try {
      const purpose = authMode === 'register' ? 'register' : authMode === 'reset_password' ? 'reset_password' : 'login'
      const res = await apiRequest('/api/auth/email-code', {
        method: 'POST',
        body: { email: authEmail.trim(), purpose },
      })
      if (res?.devCode) {
        setAuthCode(String(res.devCode))
        setAuthHint(`联调模式：验证码已直接回显（devCode: ${res.devCode}），可直接填入继续。`)
      } else {
        setAuthHint('验证码已发送到邮箱，请查收后填写。')
      }
    } catch (err) {
      setAuthError(err?.message || '验证码发送失败，请稍后重试')
    } finally {
      setAuthBusy(false)
    }
  }

  const completeAuthentication = (res, startSessionKey) => {
    if (getSessionKey() !== startSessionKey) throw new Error('会话已切换，请重试。')
    if (!res?.sessionToken || !hasUserId(res.user)) throw new Error('服务端未返回有效的账号身份。')
    migrateLegacyLocalDrafts()
    const startSnapshot = captureSessionSnapshot()
    if (startSnapshot.key !== startSessionKey || !isSessionSnapshotActive(startSnapshot)) throw new Error('会话已切换，请重试。')
    try {
      const probeKey = 'guanwo_login_storage_probe'
      const storage = window.localStorage
      storage.setItem(probeKey, '1')
      const written = storage.getItem(probeKey) === '1'
      storage.removeItem(probeKey)
      if (!written) throw new Error('登录存储探测未读回写入值')
    } catch {
      throw new Error('无法保存登录会话，请清理浏览器存储空间后重试')
    }
    if (!isSessionSnapshotActive(startSnapshot)) throw new Error('会话已切换，请重试。')
    setPosterState(null)
    if (!clearUserSessionCaches(startSnapshot) || captureSessionSnapshot().token !== startSnapshot.token) {
      throw new Error('会话已切换，请重试。')
    }
    if (startSnapshot.token) setPendingLogout(true, { notify: false, forToken: startSnapshot.token })
    const preparedSnapshot = captureSessionSnapshot()
    const targetSnapshot = buildSessionSnapshotForToken(res.sessionToken)
    const entry = { user: res.user, sessionTag: targetSnapshot.tag }
    if (!writeJsonCache(sessionCacheKey(USER_INFO_KEY, targetSnapshot), entry) ||
        !isSessionSnapshotActive(preparedSnapshot)) {
      if (isSessionSnapshotActive(preparedSnapshot)) announceSessionChange(preparedSnapshot)
      throw new Error('无法保存账号资料，请检查浏览器存储后重试')
    }
    if (!setSessionToken(res.sessionToken, { notify: false, preservePendingLogout: true, expectedToken: preparedSnapshot.token })) {
      const cacheKey = sessionCacheKey(USER_INFO_KEY, targetSnapshot)
      if (window.localStorage.getItem(cacheKey) === JSON.stringify(entry)) window.localStorage.removeItem(cacheKey)
      if (window.localStorage.getItem(SESSION_TOKEN_KEY) !== preparedSnapshot.token) throw new Error('会话已切换，请重试。')
      if (isSessionSnapshotActive(preparedSnapshot)) announceSessionChange(preparedSnapshot)
      throw new Error('无法保存登录会话，请清理浏览器存储空间后重试')
    }
    if (window.localStorage.getItem(SESSION_TOKEN_KEY) !== res.sessionToken) {
      throw new Error('会话已切换，请重试。')
    }
    setPendingLogout(false, { notify: false, expectedToken: res.sessionToken })
    const loginSnapshot = captureSessionSnapshot()
    if (loginSnapshot.token !== res.sessionToken || !isSessionSnapshotActive(loginSnapshot)) {
      if (window.localStorage.getItem(SESSION_TOKEN_KEY) === res.sessionToken) setPendingLogout(true, { notify: false, forToken: res.sessionToken })
      throw new Error('会话已切换，请重试。')
    }
    applyUser(res.user, loginSnapshot)
    announceSessionChange(loginSnapshot)
    setRotateResult(null)
    setShowToken(false)
  }

  const submitAuth = async () => {
    setAuthHint('')
    setAuthError('')
    setAuthBusy(true)
    try {
      const startSessionKey = getSessionKey()
      const commitAuthentication = async res => {
        const commit = () => completeAuthentication(res, startSessionKey)
        if (globalThis.navigator?.locks?.request) await globalThis.navigator.locks.request(SESSION_TOKEN_KEY, commit)
        else commit()
      }
      if (authMode === 'register') {
        if (!authTurnstileToken) throw new Error('请先完成人机验证')
        const res = await apiRequest('/api/auth/register', {
          method: 'POST',
          body: {
            email: authEmail.trim(),
            password: authPassword,
            nickname: authNickname.trim() || undefined,
            turnstileToken: authTurnstileToken,
          },
        })
        await commitAuthentication(res)
        setAuthHint('注册成功，已自动登录。')
        setShowAuthDrawer(false)
      } else if (authMode === 'login') {
        const res = await apiRequest('/api/auth/login', {
          method: 'POST',
          body: { email: authEmail.trim(), password: authPassword },
        })
        await commitAuthentication(res)
        setAuthHint('登录成功。')
        setShowAuthDrawer(false)
      } else {
        await apiRequest('/api/auth/reset-password', {
          method: 'POST',
          body: { email: authEmail.trim(), code: authCode.trim(), newPassword: authPassword },
        })
        setAuthHint('密码已重置，请用新密码登录。')
        setAuthMode('login')
      }
      resetAuthState()
    } catch (err) {
      if (authMode === 'register') setAuthChallengeKey(v => v + 1)
      setAuthError(err?.message || '操作失败，请稍后重试')
    } finally {
      setAuthBusy(false)
    }
  }

  const handleLogout = async () => {
    setPosterState(null)
    migrateLegacyLocalDrafts()
    setPendingLogout(true, { notify: false })
    const logoutRequest = apiRequest('/api/auth/logout', { method: 'POST', body: {} })
    clearUserSessionCaches()
    const tokenCleared = clearSessionToken()
    const startSessionKey = getSessionKey()
    setRotateResult(null)
    setShowToken(false)
    applyUser(null, startSessionKey)
    setLiveMcp(getLiveMcpInfo())
    try {
      await logoutRequest
      if (tokenCleared && getSessionKey() === startSessionKey) setPendingLogout(false)
    } catch {
      // 登出标记在离线和刷新后继续隔离旧 Cookie。
    }
  }

  /* ---------------- MCP 凭证 ---------------- */

  const handleRotateToken = async () => {
    const session = getSessionKey()
    setRotateBusy(true)
    setRotateResult(null)
    try {
      const res = await apiRequest('/api/me/mcp/rotate', { method: 'POST', body: {} })
      if (session !== getSessionKey()) return
      setRotateResult({
        tokenPlaintext: res?.tokenPlaintext || '',
        tokenMasked: res?.tokenMasked || '',
        httpEndpoint: res?.httpEndpoint || '',
      })
      setLiveMcp(getLiveMcpInfo())
      syncAgentStatusFromApi()
    } catch (err) {
      if (session === getSessionKey()) {
        setRotateResult({ error: err?.message || '轮换失败，请稍后重试' })
      }
    } finally {
      setRotateBusy(false)
    }
  }

  /* ---------------- 社媒署名 ---------------- */

  const handleSaveSocialLinks = async () => {
    const session = getSessionKey()
    setSocialSaving(true)
    setSocialHint('')
    try {
      const res = await apiRequest('/api/me/profile', {
        method: 'PATCH',
        body: {
          socialLinks: {
            xiaohongshu: socialLinks.xiaohongshu?.trim() || '',
            douyin: socialLinks.douyin?.trim() || '',
            weibo: socialLinks.weibo?.trim() || '',
          },
        },
      })
      if (session !== getSessionKey()) return
      if (res?.user) applyUser(res.user, session)
      setSocialHint('已保存。社媒署名仅作中性展示，不支持外链与主动导流。')
    } catch (err) {
      if (session !== getSessionKey()) return
      if (err?.status === 422) {
        const reasons = Array.isArray(err?.details) ? err.details.join('；') : err?.message
        setSocialHint(`保存被拒：${reasons}`)
      } else {
        setSocialHint(`保存失败：${err?.message || '请稍后重试'}`)
      }
    } finally {
      setSocialSaving(false)
    }
  }

  const handleDeletePersona = async id => {
    try {
      await deletePersonaViaApi(id)
      setMyPersonas(getPublishedPersonas())
    } catch (err) {
      console.warn('[guanwo] 删除人设失败：', err?.message || err)
    }
  }

  return (
    <AppShell>
      <PageHead title="我的" subtitle="你的角色、记忆与创作" />

      <nav role="tablist" aria-label="我的分区" className="mb-5 flex gap-1 overflow-x-auto rounded-2xl bg-white border border-black/[0.06] p-1">
        {[['overview', '总览'], ['submissions', '我的投稿'], ['assets', '我的资产'], ['favorites', '我的收藏'], ['achievements', '成就墙'], ['memories', '记忆本'], ['settings', '设置']].map(([id, label], index, all) => (
          <button key={id} type="button" role="tab" aria-selected={section === id} aria-controls={`mine-panel-${id}`} tabIndex={section === id ? 0 : -1} className={`min-h-[44px] min-w-[88px] rounded-xl px-3 text-sm font-bold whitespace-nowrap ${section === id ? 'bg-obsidian text-white' : 'text-obsidian/60'}`} onClick={() => selectSection(id)} onKeyDown={e => { const i = e.key === 'ArrowRight' ? (index + 1) % all.length : e.key === 'ArrowLeft' ? (index - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1; if (i >= 0) { e.preventDefault(); selectSection(all[i][0]) } }}>{label}</button>
        ))}
      </nav>
      <div role="tabpanel" id={`mine-panel-${section}`} aria-label={section}>

      {/* 轻量账号条 */}
      <div
        data-testid="mine-account-bar"
        className="bg-white rounded-3xl border border-black/[0.06] p-4 mb-5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-10 h-10 rounded-xl grid place-items-center text-white font-black shrink-0"
            style={{ background: '#6a4bd0' }}
          >
            {(currentUser?.nickname || '旅').slice(0, 1)}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-obsidian truncate">
              {currentUser?.nickname || '演示用户（未登录）'}
              {currentUser?.isDemo && (
                <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-lavender text-plum">
                  演示态
                </span>
              )}
              {currentUser?.role === 'admin' && (
                <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-obsidian text-white">
                  管理员
                </span>
              )}
            </div>
            <div className="text-[11px] text-obsidian/50 truncate">
              {currentUser?.email || '未登录 · 数据保存在本机（零门槛演示态）'}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
              online ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-amber-50 text-amber-700 border border-amber-200/70'
            }`}
          >
            {online ? '后端已连接' : '暂时无法检测服务状态'}
          </span>
          {currentUser && !currentUser.isDemo ? (
            <button type="button" onClick={handleLogout} className="chip !py-1.5 !text-[11px]">
              退出登录
            </button>
          ) : (
            <button
              type="button"
              data-testid="open-auth-drawer"
              onClick={() => {
                setShowAuthDrawer(true)
                setAuthMode('login')
                resetAuthState()
              }}
              className="px-3.5 py-1.5 rounded-full text-[11px] font-bold text-white"
              style={{ background: '#080909' }}
            >
              登录 / 注册
            </button>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-black/[0.06] p-4 mb-5 text-xs text-obsidian/60 flex items-start gap-2.5">
        <AppIcon name="lock" size={15} className="text-plum mt-0.5 shrink-0" />
        仅当你授权外部客户端接入专属 MCP / Skill 时同步记忆与成就；私人记忆仅本人可见，绝不进入公开广场。
      </div>

      {expiringMemories.length > 0 && <div className="mb-5 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900"><strong>记忆到期提醒</strong><div className="mt-2 flex flex-wrap gap-2">{expiringMemories.map(item => <Link key={`${item.personaId}-${item.id}`} className="min-h-[44px] rounded-xl bg-white px-3 py-2 underline" to={`/app/mine/bond/${item.personaId}#memories`}>{item.personaName || '角色'}：{item.isExpired ? '已过期' : `${item.daysLeft} 天后到期`}</Link>)}</div></div>}
      {section === 'assets' && <AssetCenter />}
      {section === 'overview' && <CreatorAnalyticsPanel />}
      {section === 'overview' && <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {[
          ['已解锁心动成就', `${unlockedAchs.length} 枚`, `共 ${allAchievements.length} 枚图鉴`],
          ['专属角色羁绊档案', `${evolvedBonds.length} 个`, '外部 MCP 静默读写中'],
          ['我创作 / 发布的人设', `${myPersonas.length} 个`, '已同步至共创广场瀑布流'],
          ['我收藏的人设', `${favoritePersonas.length} 个`, '随时在详情或试聊重温'],
        ].map(([t, n, sub]) => (
          <div key={t} className="bg-white rounded-3xl p-6 border border-black/[0.06]">
            <div className="text-sm text-obsidian/50">{t}</div>
            <div className="text-3xl font-black text-plum mt-2 font-display">{n}</div>
            <div className="text-xs text-obsidian/45 mt-1">{sub}</div>
          </div>
        ))}
      </div>}

      {/* 专属角色羁绊档案 · 外部 MCP 静默演化 */}
      {section === 'overview' && <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mb-8">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
            <AppIcon name="target" size={18} className="text-plum" />
            专属角色羁绊档案 · User × Persona
          </div>
          <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-lavender text-plum inline-flex items-center gap-1">
            <AppIcon name="lock" size={11} />
            仅外部 MCP 静默调整 · 不可手动修改
          </span>
        </div>

        {evolvedBonds.length > 0 ? (
          <div className="grid md:grid-cols-2 gap-3.5">
            {evolvedBonds.map(({ char, bond, schema, activeValues, chemistry }) => (
              <div key={char.id} className="rounded-2xl p-4 bg-surface border border-black/[0.05] flex flex-col justify-between gap-3">
                <Link to={`/app/mine/bond/${char.id}`} className="block group">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-xl overflow-hidden shrink-0 grid place-items-center text-white font-black"
                      style={{ background: char.grad }}
                    >
                      {char.coverImage ? (
                        <img
                          src={char.coverImage}
                          alt={char.name}
                          className={char.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-1'}
                        />
                      ) : (
                        char.name.slice(0, 1)
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-obsidian truncate">
                          {char.name} · {chemistry.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-plum border border-plum/15 shrink-0">
                          {bond.turnCount} 轮
                        </span>
                      </div>
                      <div className="text-[11px] text-obsidian/55 truncate mt-0.5">
                        当前情绪：{bond.moodTag}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {schema.map(m => (
                      <span
                        key={m.key}
                        className="px-2 py-0.5 rounded-full text-[11px] font-bold"
                        style={{ background: m.badgeBg || '#ece8fa', color: m.badgeText || '#5747a8' }}
                      >
                        {m.label} {activeValues?.[m.key] ?? m.initialValue ?? 50}
                      </span>
                    ))}
                  </div>
                </Link>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Link
                    to={`/app/mine/bond/${char.id}`}
                    className="px-3 py-1 rounded-full bg-obsidian text-white text-[11px] font-bold hover:opacity-90"
                  >
                    查看专属档案
                  </Link>
                  <button
                    type="button"
                    onClick={() => openBondPoster({ char, bond, schema })}
                    className="px-3 py-1 rounded-full bg-white text-plum border border-plum/20 text-[11px] font-bold hover:border-plum/45 inline-flex items-center gap-1"
                  >
                    <AppIcon name="picture" size={12} /> 生成海报
                  </button>
                  <Link
                    to={`/app/chat/${char.id}`}
                    className="px-3 py-1 rounded-full bg-lavender text-plum text-[11px] font-bold hover:opacity-85"
                  >
                    继续试聊
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl p-4 bg-surface text-xs text-obsidian/60 leading-relaxed flex flex-wrap items-center justify-between gap-3">
            <span>
              还没有已演化的专属角色档案。打开任意角色详情页进入「试聊」或绑定外部 MCP 客户端对话后，系统会根据角色启用的属性维度在这里沉淀你的专属关系数值。
            </span>
            <Link to="/app" className="px-3 py-1.5 rounded-full bg-obsidian text-white text-[11px] font-bold shrink-0">
              去发现广场挑角色 →
            </Link>
          </div>
        )}
      </div>}

      {section === 'submissions' && (myPersonas.length > 0 || (unclaimedDrafts.length > 0 && !draftRecoveryDismissed)) && (
        <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mb-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
              <AppIcon name="picture" size={18} className="text-plum" />
              我创作 / 发布的角色作品（{myPersonas.length}）
            </div>
            <Link to="/app/workshop" className="chip !py-1.5">
              <AppIcon name="add" size={12} /> 继续捏新角色
            </Link>
          </div>
          {unclaimedDrafts.length > 0 && !draftRecoveryDismissed && (
            <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-obsidian">
              <h3 className="font-bold">恢复旧版工坊草稿（{unclaimedDrafts.length}）</h3>
              <p className="my-2">这些草稿保存在当前浏览器，确认认领后才会加入当前会话的创作列表。</p>
              <ul className="space-y-2">
                {unclaimedDrafts.map(draft => {
                  const timestamp = draft.updatedAt || draft.publishedAt || draft.createdAt
                  const date = timestamp ? new Date(timestamp) : null
                  return (
                    <li key={draft.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{draft.name || '未命名草稿'}</span>
                      <span className="text-obsidian/60">{date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : '时间未知'}</span>
                      <button type="button" className="chip" onClick={() => {
                        const key = getSessionKey()
                        if (key !== renderedSessionKey || !window.confirm('确认将此草稿认领到当前会话？')) return
                        if (getSessionKey() !== key) return
                        setDraftRecoveryError(claimLegacyDraft(draft.id) ? '' : '无法认领草稿，请检查浏览器存储后重试。')
                      }}>{currentUser ? '认领到当前账号' : '认领到当前会话'}</button>
                      <button type="button" className="chip" onClick={() => {
                        if (!window.confirm('确认永久丢弃此旧版草稿？')) return
                        setDraftRecoveryError(discardUnclaimedLegacyDraft(draft.id) ? '' : '无法丢弃草稿，请重试。')
                      }}>丢弃</button>
                    </li>
                  )
                })}
              </ul>
              {draftRecoveryError && <p role="alert" className="mt-2 text-rose-700">{draftRecoveryError}</p>}
              <button type="button" className="chip mt-3" onClick={() => setDraftRecoveryDismissed(true)}>暂不处理</button>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            {myPersonas.map(p => (
              <div key={p.id} className="rounded-2xl p-4 bg-surface border border-black/[0.05] flex items-center gap-3.5">
                <div
                  className="w-14 h-14 rounded-xl overflow-hidden shrink-0 grid place-items-center text-white font-black"
                  style={{ background: p.grad }}
                >
                  {p.coverImage ? (
                    <img
                      src={p.coverImage}
                      alt={p.name}
                      className={p.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-1'}
                    />
                  ) : (
                    p.name.slice(0, 1)
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-sm text-obsidian truncate flex items-center gap-2">
                    <span className="truncate">
                      {p.name} · {p.typeLabel}
                    </span>
                    <AuditBadge status={p.auditStatus} reason={p.auditReason} />
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px]">{{ public: '公开', unlisted: '仅链接', private: '私密' }[p.visibility || 'public']}</span>
                  </div>
                  <div className="text-[11px] text-obsidian/55 truncate mt-0.5">{p.identity}</div>
                  {p.auditStatus === 'rejected' && p.auditReason && (
                    <div className="text-[11px] text-rose-600 mt-1">驳回原因：{p.auditReason}</div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-1">{['public', 'unlisted', 'private'].map(value => <button key={value} type="button" disabled={visibilityBusy === p.id} aria-pressed={(p.visibility || 'public') === value} onClick={() => changeVisibility(p, value)} className={`min-h-[44px] rounded-lg border px-2 text-xs ${(p.visibility || 'public') === value ? 'bg-plum text-white' : 'bg-white'}`}>{{ public: '公开', unlisted: '仅链接', private: '私密' }[value]}</button>)}<button type="button" className="min-h-[44px] rounded-lg border px-2 text-xs" onClick={() => copyPersonaLink(p)}>复制分享链接</button></div>
                  {p.visibility === 'unlisted' && <p className="mt-1 text-xs text-obsidian/60">不会进入广场列表，仅持有链接或短码可打开</p>}
                  <div className="flex items-center gap-2 mt-2">
                    <Link
                      to={`/app/char/${p.id}`}
                      className="px-2.5 py-1 rounded-full bg-obsidian text-white text-[11px] font-bold hover:opacity-90"
                    >
                      打开详情与开本
                    </Link>
                    <Link
                      to={`/app/chat/${p.id}`}
                      className="px-2.5 py-1 rounded-full bg-lavender text-plum text-[11px] font-bold hover:opacity-85"
                    >
                      试聊
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleDeletePersona(p.id)}
                      className="ml-auto text-[11px] text-rose-500 hover:text-rose-600 font-semibold inline-flex items-center gap-0.5"
                      title="下架删除"
                    >
                      <AppIcon name="delete" size={12} /> 删除
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 我的收藏 */}
      {section === 'favorites' && (
        <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mb-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
              <AppIcon name="collect" size={18} className="text-plum" />
              我的收藏 · {favoritePersonas.length}
            </div>
            <Link to="/app" className="chip !py-2 min-h-[44px] inline-flex items-center gap-1">
              去发现广场逛逛 <AppIcon name="right" size={12} />
            </Link>
          </div>

          <div className="mb-4 flex flex-wrap gap-2"><button type="button" className={`chip min-h-[44px] ${!selectedCollection ? 'active' : ''}`} aria-pressed={!selectedCollection} onClick={() => setSelectedCollection('')}>全部收藏（{favoritePersonas.length}）</button>{collections.map(item => <button key={item.id} type="button" className={`chip min-h-[44px] ${selectedCollection === item.id ? 'active' : ''}`} aria-pressed={selectedCollection === item.id} onClick={() => setSelectedCollection(item.id)}>{item.name} {item.moodTag}（{item.itemCount ?? item.personaIds?.length ?? 0}）</button>)}</div>
          <div className="mb-4 flex flex-wrap gap-2"><button type="button" className="chip min-h-[44px]" onClick={() => manageCollection('create')}>新建收藏夹</button>{selectedCollection && <><button type="button" className="chip min-h-[44px]" onClick={() => manageCollection('edit')}>重命名 / 编辑</button><button type="button" className="chip min-h-[44px]" onClick={() => manageCollection('delete')}>删除收藏夹</button></>}</div>
          {(selectedCollection ? favoritePersonas.filter(p => collections.find(item => item.id === selectedCollection)?.personaIds?.includes(p.id)) : favoritePersonas).length === 0 ? (
            <div className="rounded-2xl bg-surface p-5 text-xs text-obsidian/65 leading-relaxed flex flex-wrap items-center justify-between gap-3">
              <span>
                还没有收藏的人设。在广场或角色详情页点一下「收藏」，喜欢的人设就会一直留在这里方便随时重温或试聊。
              </span>
              <Link
                to="/app"
                className="min-h-[44px] px-4 py-2 rounded-full bg-obsidian text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
              >
                去发现广场逛逛 →
              </Link>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3.5">
              {(selectedCollection ? favoritePersonas.filter(p => collections.find(item => item.id === selectedCollection)?.personaIds?.includes(p.id)) : favoritePersonas).map(p => (
                <div key={p.id} className="rounded-2xl p-4 bg-surface border border-black/[0.05] flex items-center gap-3.5">
                  <div
                    className="w-14 h-14 rounded-xl overflow-hidden shrink-0 grid place-items-center text-white font-black"
                    style={{ background: p.grad }}
                  >
                    {p.coverImage ? (
                      <img
                        src={p.coverImage}
                        alt={p.name}
                        className={p.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-1'}
                      />
                    ) : (
                      (p.name || '角').slice(0, 1)
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-sm text-obsidian truncate flex items-center gap-2">
                      <span className="truncate">
                        {p.name} · {p.typeLabel || p.category || '人设'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-lavender text-plum shrink-0">
                        {p.savesCount || 0} 收藏
                      </span>
                    </div>
                    <div className="text-[11px] text-obsidian/55 truncate mt-0.5">{p.identity || p.tagline || '专属角色'}</div>
                    <div className="mt-2 flex flex-wrap gap-2">{collections.map(item => <button key={item.id} type="button" className={`min-h-[44px] max-w-full rounded-full border px-3 py-1.5 text-xs whitespace-normal break-words ${item.personaIds?.includes(p.id) ? 'border-plum/40 bg-plum/10 text-plum font-semibold' : 'bg-white'}`} onClick={() => toggleCollectionPersona(item, p, !item.personaIds?.includes(p.id))}>{item.personaIds?.includes(p.id) ? `移出 ${item.name}` : `加入 ${item.name}`}</button>)}</div>
                    <div className="flex flex-wrap items-center gap-2 mt-2.5">
                      <Link
                        to={`/app/char/${p.id}`}
                        className="min-h-[44px] px-3.5 py-2 rounded-full bg-obsidian text-white text-[11px] font-bold hover:opacity-90 inline-flex items-center"
                      >
                        详情与开本
                      </Link>
                      <Link
                        to={`/app/chat/${p.id}`}
                        className="min-h-[44px] px-3.5 py-2 rounded-full bg-lavender text-plum text-[11px] font-bold hover:opacity-85 inline-flex items-center"
                      >
                        试聊
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleUnsaveFavorite(p)}
                        className="ml-auto min-h-[44px] px-3 py-2 rounded-full border border-black/[0.08] bg-white text-[11px] text-obsidian/70 hover:text-rose-600 hover:border-rose-200 font-semibold inline-flex items-center gap-1"
                        title="从我的收藏中移除"
                      >
                        <AppIcon name="delete" size={12} /> 取消收藏
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 成就徽章墙 · 心动定格馆 */}
      {section === 'achievements' && <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mb-8">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
            <AppIcon name="koubei" size={18} className="text-plum" />
            成就徽章墙 · 心动定格馆
          </div>
          <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-lavender text-plum inline-flex items-center gap-1">
            <AppIcon name="lock" size={11} /> 仅外部 Agent 自主解锁，不可手动点亮
          </span>
        </div>

        {unlockedAchs.length === 0 ? (
          <div className="rounded-2xl bg-surface p-4 text-xs text-obsidian/60 leading-relaxed">
            还没有已定格的心动成就。去和角色试聊，或在外部 Agent 接入后由它在真实对话中自主调用 <span className="font-mono">unlock_achievement</span> 定格属于你们的瞬间。
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {unlockedAchs.map(a => (
              <div
                key={a.id}
                className="rounded-2xl p-4 bg-surface border border-plum/15 hover:border-plum/40 transition flex flex-col justify-between gap-3"
              >
                <Link to={`/app/mine/achievement/${a.id}`} className="block group">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="avatar w-9 h-9 text-xs font-black text-white rounded-xl shrink-0"
                        style={{ background: a.charGrad }}
                      >
                        <span className="relative z-10">{a.charName.slice(0, 1)}</span>
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-obsidian truncate group-hover:text-plum transition-colors">
                          {a.title}
                        </div>
                        <div className="text-[11px] text-obsidian/50 truncate">
                          {a.charName} · {a.unlockedAt} · {a.client}
                        </div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-obsidian text-white shrink-0">
                      {a.rarity}
                    </span>
                  </div>
                  <div className="mt-3 rounded-xl bg-white p-3 text-xs text-obsidian/85 leading-relaxed">
                    {a.quote}
                  </div>
                  {a.monologue && (
                    <div className="mt-2 rounded-xl bg-lavender/75 px-3 py-2 text-[11px] text-[#4a4370] leading-relaxed">
                      {a.monologue}
                    </div>
                  )}
                </Link>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-plum font-semibold pt-1">
                  <span>{a.playMode}</span>
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openPoster({
                          initialTemplate: 'achievement',
                          character: null,
                          bond: null,
                          schema: null,
                          activeMemberName: '',
                          achievement: a,
                        })
                      }
                      className="px-2.5 py-1 rounded-full bg-white border border-plum/20 text-plum text-[11px] font-bold inline-flex items-center gap-1 hover:border-plum/45"
                    >
                      <AppIcon name="picture" size={12} /> 生成定格海报
                    </button>
                    <Link
                      to={`/app/mine/achievement/${a.id}`}
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      查看心动定格 <AppIcon name="right" size={12} />
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 待触发成就线索 */}
        <div className="mt-4 pt-4 border-t border-black/[0.06]">
          <div className="text-xs font-bold text-obsidian/50 mb-2.5">待触发图鉴线索（{lockedAchs.length} 枚未解锁）</div>
          {lockedAchs.length === 0 ? (
            <div className="rounded-2xl bg-surface/70 p-4 text-xs text-obsidian/50">
              所有图鉴线索都已被真实对话中的心动瞬间点亮。
            </div>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(showAllClues ? lockedAchs : lockedAchs.slice(0, 6)).map(a => (
                  <Link
                    to={`/app/mine/achievement/${a.id}`}
                    key={a.id}
                    className="rounded-2xl p-3 bg-surface/70 border border-dashed border-black/[0.1] hover:border-plum/30 transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-obsidian/70 inline-flex items-center gap-1.5 truncate">
                        <AppIcon name="lock" size={11} className="text-obsidian/40 shrink-0" />
                        {a.title}
                      </span>
                      <span className="text-[10px] font-bold text-plum shrink-0">{a.charName}</span>
                    </div>
                    <div className="text-[11px] text-obsidian/45 mt-1 line-clamp-2">{a.condition}</div>
                  </Link>
                ))}
              </div>
              {lockedAchs.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllClues(v => !v)}
                  className="mt-3 px-3.5 py-1.5 rounded-full bg-surface border border-black/[0.06] text-[11px] font-bold text-plum hover:border-plum/30 inline-flex items-center gap-1.5"
                >
                  <AppIcon name={showAllClues ? 'under' : 'down_s'} size={12} />
                  {showAllClues ? '收起线索' : `展开全部 ${lockedAchs.length} 枚线索`}
                </button>
              )}
            </>
          )}
        </div>
      </div>}

      {/* 我的 MCP 连接器凭证 */}
      {section === 'settings' && <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mb-8">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
              <AppIcon name="link" size={18} className="text-plum" />
              我的 MCP 连接器凭证
            </div>
            <p className="text-xs text-obsidian/50 mt-0.5">
              绑定到支持 MCP 的客户端后，任意已领养或自建角色都可同步记忆、调用表情包并自主解锁成就。
            </p>
          </div>
          <span
            data-testid="mine-agent-status"
            className={`px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 ${
              agentConnected
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                : 'bg-amber-50 text-amber-700 border border-amber-200/80'
            }`}
          >
            {agentConnected ? (
              <>
                <AppIcon name="selected" size={12} />
                已接入{liveMcp?.lastClientName ? ` · ${liveMcp?.lastClientName}` : ''} ✓
              </>
            ) : (
              <>
                <AppIcon name="link" size={12} /> 状态：等待检测中{online ? '' : '（请检查网络后重试）'}
              </>
            )}
          </span>
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-surface">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-obsidian/50">远程 MCP Endpoint（Streamable HTTP）</div>
              <div className="text-xs font-mono text-obsidian mt-0.5 truncate">{liveMcp?.httpEndpoint || '—'}</div>
            </div>
            <button
              type="button"
              onClick={() => copyVal('endpoint', liveMcp?.httpEndpoint)}
              className="chip !py-1.5"
            >
              <AppIcon name={copiedField === 'endpoint' ? 'selected' : 'content'} size={12} />
              {copiedField === 'endpoint' ? '已复制' : '复制地址'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-surface">
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-obsidian/50">个人 Bearer Token</div>
              <div className="text-xs font-mono text-obsidian mt-0.5 truncate">
                {showToken ? liveMcp?.tokenFull || liveMcp?.tokenMasked : liveMcp?.tokenMasked || '—'}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setShowToken(v => !v)} className="chip !py-1.5">
                <AppIcon name="eye" size={12} />
                {showToken ? '隐藏' : '显示'}
              </button>
              <button
                type="button"
                onClick={() => copyVal('token', liveMcp?.tokenFull)}
                className="chip !py-1.5"
              >
                <AppIcon name={copiedField === 'token' ? 'selected' : 'content'} size={12} />
                {copiedField === 'token' ? '已复制' : '复制 Token'}
              </button>
              <button
                type="button"
                data-testid="rotate-mcp-token"
                onClick={handleRotateToken}
                disabled={rotateBusy || !online}
                className="chip !py-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                title="轮换后旧 Token 立即失效，新 Token 仅本次明文展示"
              >
                <AppIcon name="refresh" size={12} />
                {rotateBusy ? '轮换中…' : '轮换 Token'}
              </button>
            </div>
          </div>
        </div>

        {rotateResult && (
          <div
            data-testid="rotate-token-result"
            className={`mt-2.5 rounded-2xl px-3.5 py-3 text-[11px] font-semibold leading-relaxed ${
              rotateResult.error
                ? 'bg-rose-50 text-rose-700 border border-rose-200/70'
                : 'bg-amber-50 text-amber-800 border border-amber-200/70'
            }`}
          >
            {rotateResult.error ? (
              rotateResult.error
            ) : (
              <div className="space-y-1.5">
                <div>新 Token 已生成，旧 Token 立即失效。以下明文仅本次展示：</div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="px-2 py-1 rounded bg-white font-mono text-[11px] break-all">
                    {rotateResult.tokenPlaintext}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyVal('rotate', rotateResult.tokenPlaintext)}
                    className="px-2.5 py-1 rounded-full bg-white border border-amber-300/60 text-[11px] font-bold"
                  >
                    <AppIcon name={copiedField === 'rotate' ? 'selected' : 'content'} size={11} />
                    {copiedField === 'rotate' ? '已复制' : '复制'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div
          data-testid="mine-agent-sim-row"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-lavender/60 border border-plum/15"
        >
          <div className="text-[11px] text-obsidian/65 leading-relaxed flex-1 min-w-[200px]">
            {agentConnected
              ? '外部 Agent 已接入 ✓ 打开任意角色详情页或试聊页，可复制「管我一下 + 6 位短码」短指令直接唤出角色。'
              : online
                ? '尚未检测到外部 Agent 接入。请把上方 MCP 配置粘贴进客户端并完成一次调用，服务端会在收到调用后自动标记为已接入。'
                : '尚未检测到外部 Agent 接入。当前后端不可达，请恢复连接后重新检测。'}
          </div>
          {agentConnected ? (
            <button
              type="button"
              data-testid="mine-reset-agent"
              onClick={() => setAgentConnected(false)}
              className="chip !py-1.5"
            >
              重置为未接入
            </button>
          ) : (
            <button
              type="button"
              data-testid="mine-simulate-connect"
              onClick={() => {
                if (online) {
                  syncAgentStatusFromApi().then(() => {
                    setAgentConnectedState(isAgentConnected())
                    setLiveMcp(getLiveMcpInfo())
                  })
                  return
                }
                setAgentConnected(false)
              }}
              className="chip !py-1.5"
            >
              <AppIcon name="link" size={12} />
              重新检测接入状态
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-obsidian/55">
          <span className="font-bold text-obsidian/70">已验证可直连：</span>
          {['你常用的 AI 工具', '支持 MCP 的客户端', '标准 MCP 配置'].map(cli => (
            <span key={cli} className="px-2.5 py-1 rounded-full bg-lavender text-plum font-semibold">
              {cli}
            </span>
          ))}
          <span className="px-2.5 py-1 rounded-full bg-surface text-obsidian/55">
            具体能力取决于客户端自身支持情况
          </span>
        </div>
      </div>}

      {section === 'overview' && <>
      <SectionTitle>
        <span className="inline-flex items-center gap-2">
          <AppIcon name="calendar" size={18} className="text-plum" />最近聊过
        </span>
      </SectionTitle>
      <div className="grid sm:grid-cols-2 gap-3">
        {recentChats.length > 0 ? (
          recentChats.map(({ char, bond }) => (
            <Link
              to={`/app/mine/bond/${char.id}`}
              key={char.id}
              className="bg-white rounded-2xl border border-black/[0.06] p-4 flex items-center gap-4 card-hover"
            >
              <div className="avatar w-12 h-12 text-lg font-black text-white rounded-xl shrink-0" style={{ background: char.grad }}>
                <span className="relative z-10">{char.name.slice(0, 1)}</span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm text-obsidian">
                  {char.name} · {char.category}
                </div>
                <div className="text-[11px] text-obsidian/45 mt-1 truncate">
                  {char.playMode} · {bond?.moodTag || '已对齐开场状态'} · {bond?.turnCount || 0} 轮
                </div>
              </div>
              <AppIcon name="right" size={16} className="text-obsidian/35" />
            </Link>
          ))
        ) : (
          CHARACTERS.slice(0, 4).map(c => (
            <Link to={`/app/mine/bond/${c.id}`} key={c.id} className="bg-white rounded-2xl border border-black/[0.06] p-4 flex items-center gap-4 card-hover">
              <div className="avatar w-12 h-12 text-lg font-black text-white rounded-xl shrink-0" style={{ background: c.grad }}>
                <span className="relative z-10">{c.name.slice(0, 1)}</span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm text-obsidian">{c.name} · {c.category}</div>
                <div className="text-[11px] text-obsidian/45 mt-1">{c.playMode} · 上次站位：撒娇被管</div>
              </div>
              <AppIcon name="right" size={16} className="text-obsidian/35" />
            </Link>
          ))
        )}
      </div>
      </>}
      {section === 'memories' && <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mt-8">
        <SectionTitle>
          <span className="inline-flex items-center gap-2">
            <AppIcon name="collection" size={18} className="text-plum" />他记得你的事 · 私人记忆本
          </span>
        </SectionTitle>
        {privateMemoryChars.length === 0 ? (
          <div className="rounded-2xl bg-surface p-4 text-xs text-obsidian/55 leading-relaxed">
            还没有任何私人记忆。打开任意角色的「专属羁绊档案」或先试聊几句，他记得你的事都会出现在这里。
          </div>
        ) : (
          privateMemoryChars.map(item => (
            <div
              key={item.personaId}
              className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-surface mb-2 last:mb-0"
            >
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-obsidian flex flex-wrap items-center gap-1.5">
                  <span>{item.name}</span>
                  <span className="px-2 py-0.5 rounded-full bg-white text-plum border border-plum/15 text-[10px] font-bold">
                    {item.memoryCount} 条记忆
                  </span>
                </div>
                <div className="text-[11px] text-obsidian/50 mt-0.5 truncate">
                  {item.preview || (item.hasBondRecord ? '暂无私人记忆 · 已建立专属羁绊档案' : '暂无记录')}
                </div>
              </div>
              <Link to={`/app/mine/bond/${item.personaId}#memories`} className="chip !py-1.5 shrink-0">
                编辑
              </Link>
            </div>
          ))
        )}
      </div>}
      {section === 'settings' && <>
      <div className="bg-white rounded-3xl border border-black/[0.06] p-6 mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="font-bold text-obsidian">个人主页 · 社媒署名（中性展示，不主动导流）</div>
          <button
            type="button"
            data-testid="save-social-links"
            onClick={handleSaveSocialLinks}
            disabled={socialSaving || !online}
            className="px-3.5 py-1.5 rounded-full text-[11px] font-bold text-white disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ background: '#080909' }}
          >
            {socialSaving ? '保存中…' : '保存署名'}
          </button>
        </div>
        {[
          ['小红书', 'xiaohongshu'],
          ['抖音', 'douyin'],
          ['微博', 'weibo'],
        ].map(([label, key]) => (
          <div key={key} className="flex items-center gap-3 p-3.5 bg-surface rounded-2xl mb-2 last:mb-0 text-sm">
            <span className="text-obsidian/65 font-medium w-16 shrink-0">{label}</span>
            <input
              value={socialLinks[key] || ''}
              onChange={e => setSocialLinks(prev => ({ ...prev, [key]: e.target.value.slice(0, 64) }))}
              placeholder="填纯 ID 或昵称（不支持外链 / 主动导流）"
              className="flex-1 min-w-0 rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
            />
          </div>
        ))}
        {socialHint && (
          <div className="mt-2.5 rounded-2xl px-3 py-2 text-[11px] font-semibold bg-lavender/70 text-plum border border-plum/15">
            {socialHint}
          </div>
        )}
      </div></>}

      {/* 登录 / 注册 / 找回密码抽屉 */}
      {showAuthDrawer && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAuthDrawer(false)}
        >
          <div
            data-testid="auth-drawer"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-black/[0.08] max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-black/[0.06]">
              <div>
                <div className="text-[11px] font-bold tracking-widest text-plum">ACCOUNT · 账号</div>
                <h2 className="text-lg font-black mt-0.5 text-obsidian">
                  {authMode === 'register' ? '注册新账号' : authMode === 'reset_password' ? '找回密码' : '登录账号'}
                </h2>
                <p className="text-xs mt-1 text-obsidian/55">
                  不登录也能继续使用（零门槛演示态）；登录后羁绊、记忆与成就将绑定到你的账号。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAuthDrawer(false)}
                className="w-9 h-9 rounded-full bg-surface grid place-items-center text-obsidian/60 hover:text-obsidian shrink-0"
                aria-label="关闭"
              >
                <AppIcon name="close_circle" size={18} />
              </button>
            </div>

            <div className="mt-4 flex gap-1.5">
              {[
                ['login', '登录'],
                ['register', '注册'],
                ['reset_password', '找回密码'],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => switchAuthMode(mode)}
                  className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold transition ${
                    authMode === mode
                      ? 'bg-obsidian text-white'
                      : 'bg-surface text-obsidian/60 border border-black/[0.06]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-4 space-y-2.5">
              <input
                value={authEmail}
                onChange={e => setAuthEmail(e.target.value)}
                placeholder="邮箱"
                type="email"
                className="w-full rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
              />
              {authMode === 'reset_password' && (
                <div className="flex gap-2">
                  <input
                    value={authCode}
                    onChange={e => setAuthCode(e.target.value)}
                    placeholder="邮箱验证码"
                    className="flex-1 min-w-0 rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                  />
                  <button
                    type="button"
                    onClick={requestEmailCode}
                    disabled={authBusy}
                    className="px-3.5 py-2 rounded-2xl bg-lavender text-plum text-[11px] font-bold shrink-0 disabled:opacity-50"
                  >
                    获取验证码
                  </button>
                </div>
              )}
              <input
                value={authPassword}
                onChange={e => setAuthPassword(e.target.value)}
                placeholder={authMode === 'reset_password' ? '新密码（至少 8 位）' : '密码（至少 8 位）'}
                type="password"
                className="w-full rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
              />
              {authMode === 'register' && (
                <input
                  value={authNickname}
                  onChange={e => setAuthNickname(e.target.value)}
                  placeholder="昵称（可选）"
                  className="w-full rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                />
              )}
            </div>

            {authMode === 'register' && <div className="mt-4"><HumanVerification onToken={setAuthTurnstileToken} resetKey={authChallengeKey} /></div>}

            {authHint && (
              <div className="mt-3 rounded-2xl px-3 py-2 text-[11px] font-semibold bg-lavender/70 text-plum border border-plum/15">
                {authHint}
              </div>
            )}
            {authError && (
              <div className="mt-3 rounded-2xl px-3 py-2 text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/70">
                {authError}
              </div>
            )}

            <button
              type="button"
              data-testid="auth-submit"
              onClick={submitAuth}
              disabled={authBusy}
              className="mt-4 w-full py-3 rounded-2xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-50"
              style={{ background: '#080909' }}
            >
              {authBusy ? '处理中…' : authMode === 'register' ? '注册并登录' : authMode === 'reset_password' ? '重置密码' : '登录'}
            </button>
          </div>
        </div>
      )}

      </div>
      <SharePosterModal
        open={Boolean(posterState) && posterState.sessionKey === getSessionKey()}
        onClose={() => setPosterState(null)}
        initialTemplate={posterState?.initialTemplate || 'bond'}
        character={posterState?.character || null}
        bond={posterState?.bond || null}
        schema={posterState?.schema || null}
        activeMemberName={posterState?.activeMemberName || ''}
        achievement={posterState?.achievement || null}
      />
    </AppShell>
  )
}

/* ---------------- 后台 ---------------- */

const ADMIN_KEY_STORAGE = 'guanwo_admin_key_v1'

function readAdminKey() {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(ADMIN_KEY_STORAGE) || 'null')
    return !isPendingLogout() && stored?.sessionTag === getSessionTag() ? stored.key : ''
  } catch {
    return ''
  }
}

export function Admin() {
  const tabs = ['投稿审核', '内容配置', '数据看板', '举报处理', '社区共创']
  const [tab, setTab] = React.useState('投稿审核')
  const [adminKey, setAdminKey] = React.useState(() => readAdminKey())
  const [adminKeyInput, setAdminKeyInput] = React.useState(() => readAdminKey())
  const [unlocked, setUnlocked] = React.useState(false)
  const [adminError, setAdminError] = React.useState('')
  const [adminHint, setAdminHint] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  const [dashboard, setDashboard] = React.useState(null)
  const [submissions, setSubmissions] = React.useState([])
  const [reports, setReports] = React.useState([])
  const [config, setConfig] = React.useState(null)
  const [bannedInput, setBannedInput] = React.useState('')
  const [featuredInput, setFeaturedInput] = React.useState('')
  const [rejectReasons, setRejectReasons] = React.useState({})
  const refreshId = React.useRef(0)
  const adminSession = React.useRef(getSessionKey())
  const adminKeySession = React.useRef(getSessionKey())
  const [offline, setOffline] = React.useState(false)

  const adminRequest = React.useCallback((path, options = {}) => {
    const headers = { ...options.headers }
    if (adminKey && adminKeySession.current === getSessionKey()) headers['X-Admin-Key'] = adminKey
    return apiRequest(path, { ...options, headers })
  }, [adminKey])

  const handleAdminError = React.useCallback((err, fallback) => {
    setAdminHint('')
    const denied = err?.status === 401 || err?.status === 403
    if (denied || err?.offline) {
      setUnlocked(false)
      setOffline(Boolean(err?.offline))
      setSubmissions([])
      if (denied) setRejectReasons({})
      setAdminError(denied
        ? '需要管理员权限，请在上方填写 X-Admin-Key，或使用管理员账号登录。'
        : '后端不可达，暂时无法查看或处理运营数据。恢复连接后请点击“保存并验证”重试。')
      return
    }
    setAdminError(err?.message || fallback)
  }, [])

  const refresh = React.useCallback(async () => {
    const startSessionKey = getSessionKey()
    const requestId = ++refreshId.current
    setAdminError('')
    setAdminHint('')
    setOffline(false)
    setUnlocked(false)
    if (isPendingLogout()) return false
    try {
      const [dashRes, subRes, repRes, cfgRes] = await Promise.all([
        adminRequest('/api/admin/dashboard'),
        adminRequest('/api/admin/submissions', { query: { status: 'all' } }),
        adminRequest('/api/admin/reports', { query: { status: 'all' } }),
        adminRequest('/api/admin/config'),
      ])
      if (requestId !== refreshId.current || getSessionKey() !== startSessionKey) return false
      setDashboard(dashRes)
      setSubmissions(Array.isArray(subRes?.items) ? subRes.items : [])
      setReports(Array.isArray(repRes?.items) ? repRes.items : [])
      setConfig(cfgRes?.config || null)
      setBannedInput((cfgRes?.config?.extraBannedWords || []).join('\n'))
      setFeaturedInput((cfgRes?.config?.featuredPersonaIds || []).join('\n'))
      setUnlocked(true)
      return true
    } catch (err) {
      if (requestId === refreshId.current && getSessionKey() === startSessionKey) {
        handleAdminError(err, '加载失败，请稍后重试')
      }
      return false
    }
  }, [adminRequest, handleAdminError])

  React.useEffect(() => {
    const onSessionChanged = () => {
      const sessionKey = getSessionKey()
      if (adminSession.current === sessionKey) return
      adminSession.current = sessionKey
      refreshId.current += 1
      setUnlocked(false)
      setDashboard(null)
      setSubmissions([])
      setReports([])
      setConfig(null)
      setRejectReasons({})
      setBannedInput('')
      setFeaturedInput('')
      setAdminHint('')
      setAdminError('')
      setBusy(false)
      setOffline(false)
      setAdminKey('')
      setAdminKeyInput('')
      try {
        window.sessionStorage.removeItem(ADMIN_KEY_STORAGE)
      } catch {
        // 浏览器可能禁用会话存储。
      }
      refresh()
    }
    const onBootstrap = event => {
      if (event.detail?.sessionKey !== getSessionKey()) return
      if (adminSession.current !== getSessionKey()) onSessionChanged()
      else refresh()
    }
    const onStorage = event => {
      if ([SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY, null].includes(event.key)) onSessionChanged()
    }
    window.addEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
    window.addEventListener(API_BOOTSTRAP_EVENT, onBootstrap)
    window.addEventListener('storage', onStorage)
    if (adminSession.current !== getSessionKey()) onSessionChanged()
    else refresh()
    return () => {
      refreshId.current += 1
      window.removeEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
      window.removeEventListener(API_BOOTSTRAP_EVENT, onBootstrap)
      window.removeEventListener('storage', onStorage)
    }
  }, [refresh])

  const handleSaveKey = () => {
    const key = adminKeyInput.trim()
    adminKeySession.current = getSessionKey()
    try {
      window.sessionStorage.setItem(ADMIN_KEY_STORAGE, JSON.stringify({ key, sessionTag: getSessionTag() }))
    } catch {
      // ignore
    }
    if (key === adminKey) refresh()
    else {
      setRejectReasons({})
      setAdminKey(key)
    }
  }

  const handleReview = async (personaId, decision) => {
    const startSessionKey = getSessionKey()
    setBusy(true)
    setAdminError('')
    setAdminHint('')
    try {
      await adminRequest(`/api/admin/submissions/${encodeURIComponent(personaId)}/review`, {
        method: 'POST',
        body: { decision, reason: decision === 'reject' ? (rejectReasons[personaId] || '').trim() : '' },
      })
      if (getSessionKey() !== startSessionKey) return
      setRejectReasons(prev => {
        const next = { ...prev }
        delete next[personaId]
        return next
      })
      if (!await refresh() || getSessionKey() !== startSessionKey) return
      setAdminHint(decision === 'approve' ? '已通过审核，角色立即进入广场。' : '已驳回该投稿。')
    } catch (err) {
      if (getSessionKey() !== startSessionKey) return
      handleAdminError(err, '审核操作失败')
    } finally {
      if (getSessionKey() === startSessionKey) setBusy(false)
    }
  }

  const handleResolveReport = async (reportId, action) => {
    const startSessionKey = getSessionKey()
    setBusy(true)
    setAdminError('')
    setAdminHint('')
    try {
      await adminRequest(`/api/admin/reports/${encodeURIComponent(reportId)}/resolve`, {
        method: 'POST',
        body: { action, note: action === 'takedown' ? '举报核实后下架' : '举报核实后保留' },
      })
      if (getSessionKey() !== startSessionKey) return
      if (!await refresh() || getSessionKey() !== startSessionKey) return
      setAdminHint(action === 'takedown' ? '已下架被举报角色。' : '已保留该角色。')
    } catch (err) {
      if (getSessionKey() !== startSessionKey) return
      handleAdminError(err, '举报处理失败')
    } finally {
      if (getSessionKey() === startSessionKey) setBusy(false)
    }
  }

  const handleSaveConfig = async () => {
    const startSessionKey = getSessionKey()
    setBusy(true)
    setAdminError('')
    setAdminHint('')
    try {
      const res = await adminRequest('/api/admin/config', {
        method: 'PUT',
        body: {
          extraBannedWords: bannedInput
            .split(/[\n,，]/)
            .map(w => w.trim())
            .filter(Boolean),
          featuredPersonaIds: featuredInput
            .split(/[\n,，]/)
            .map(id => id.trim())
            .filter(Boolean),
        },
      })
      if (getSessionKey() !== startSessionKey) return
      setConfig(res?.config || config)
      setAdminHint('运营配置已保存并即时生效。')
    } catch (err) {
      if (getSessionKey() !== startSessionKey) return
      handleAdminError(err, '配置保存失败')
    } finally {
      if (getSessionKey() === startSessionKey) setBusy(false)
    }
  }

  const handleToggleManualReview = async value => {
    const startSessionKey = getSessionKey()
    setBusy(true)
    setAdminError('')
    setAdminHint('')
    try {
      const res = await adminRequest('/api/admin/config', {
        method: 'PUT',
        body: { requireManualReview: Boolean(value) },
      })
      if (getSessionKey() !== startSessionKey) return
      setConfig(res?.config || config)
      setAdminHint(value ? '已开启人工审核，投稿将进入待审核队列。' : '已关闭人工审核，合规投稿将直接上架。')
    } catch (err) {
      if (getSessionKey() !== startSessionKey) return
      handleAdminError(err, '配置保存失败')
    } finally {
      if (getSessionKey() === startSessionKey) setBusy(false)
    }
  }

  const metrics = dashboard?.metrics

  return (
    <AppShell>
      <PageHead title="运营后台" subtitle="投稿审核 · 内容配置 · 数据看板 · 举报处理" />

      {/* 管理员验证区 */}
      <div
        data-testid="admin-verify"
        className="bg-white rounded-3xl border border-black/[0.06] p-4 mb-5 flex flex-wrap items-center gap-3"
      >
        <div className="flex items-center gap-2 text-xs font-bold text-obsidian">
          <AppIcon name="lock" size={14} className="text-plum" />
          管理员验证
        </div>
        <input
          value={adminKeyInput}
          onChange={e => setAdminKeyInput(e.target.value)}
          placeholder="X-Admin-Key（开发默认 gw_admin_dev_key）"
          className="flex-1 min-w-[220px] rounded-xl bg-surface border border-black/[0.08] px-3.5 py-2 text-xs font-mono text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
        />
        <button
          type="button"
          data-testid="admin-verify-submit"
          onClick={handleSaveKey}
          disabled={busy}
          className="px-3.5 py-2 rounded-full text-[11px] font-bold text-white shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          style={{ background: '#080909' }}
        >
          保存并验证
        </button>
        <span
          className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
            unlocked
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
              : 'bg-amber-50 text-amber-700 border border-amber-200/70'
          }`}
        >
          {unlocked ? '已通过验证' : offline ? '离线' : '未验证'}
        </span>
      </div>

      {adminError && (
        <div className="mb-4 rounded-2xl px-3.5 py-3 text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200/70">
          {adminError}
        </div>
      )}
      {adminHint && (
        <div className="mb-4 rounded-2xl px-3.5 py-3 text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
          {adminHint}
        </div>
      )}

      <div className="flex gap-2 mb-6 overflow-x-auto scrollbar-none">
        {tabs.map(t => <button key={t} onClick={() => setTab(t)} className={`chip ${tab === t ? 'active' : ''}`}>{t}</button>)}
      </div>

      {!unlocked ? (adminError ? null : <p role="status">正在验证管理员权限…</p>) : tab === '社区共创' ? <AdminEcosystemPanel adminKey={adminKeySession.current === getSessionKey() ? adminKey : ''} onChanged={refresh} /> : tab === '数据看板' ? (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['今日新增投稿', metrics?.todaySubmissions ?? '—'],
              ['待审核', metrics?.pendingCount ?? '—'],
              ['累计领用', metrics?.totalUses ?? '—'],
              ['7日回访率', metrics?.retention7dRate != null ? `${Math.round(metrics.retention7dRate * 100)}%` : '—'],
              ['待处理举报', metrics?.pendingReports ?? '—'],
              ['待审标签建议', metrics?.pendingTagSuggestions ?? '—'],
              ['待审市场资产', metrics?.pendingMarketAssets ?? '—'],
              ['注册用户', metrics?.totalUsers ?? '—'],
              ['MCP 已接入', metrics?.totalMcpConnected ?? '—'],
            ].map(([t, n]) => (
              <div key={t} className="bg-white rounded-3xl p-6 border border-black/[0.06]">
                <div className="text-sm text-obsidian/50">{t}</div>
                <div className="text-3xl font-black text-plum mt-2 font-display">{n}</div>
              </div>
            ))}
          </div>
          <div className="bg-white rounded-3xl border border-black/[0.06] p-5">
            <div className="font-bold text-obsidian mb-3">最近操作记录</div>
            {(dashboard?.recentActivity || []).length === 0 ? (
              <div className="text-xs text-obsidian/45">暂无记录。</div>
            ) : (
              <div className="space-y-2">
                {dashboard.recentActivity.map(item => (
                  <div key={item.id} className="flex flex-wrap items-center gap-2 text-[11px] text-obsidian/60">
                    <span className="px-2 py-0.5 rounded bg-surface font-bold text-obsidian/70">{item.action}</span>
                    <span className="font-mono">{item.targetId}</span>
                    <span className="text-obsidian/40">{item.createdAt}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : tab === '投稿审核' ? (
        <div className="bg-white rounded-3xl border border-black/[0.06] overflow-hidden">
          <div className="p-5 border-b border-black/[0.06] font-bold text-obsidian">
            投稿审核 · 待处理（{submissions.filter(s => s.auditStatus === 'pending_review').length}）
          </div>
          {submissions.length === 0 ? (
            <div className="p-6 text-xs text-obsidian/45">暂无投稿记录。</div>
          ) : (
            submissions.map(s => (
              <div key={s.id} className="flex flex-wrap items-center gap-3 p-4 border-b border-black/[0.05] last:border-b-0">
                <div className="flex-1 min-w-[180px]">
                  <div className="text-sm font-bold text-obsidian">
                    {s.name} · {s.category}
                  </div>
                  <div className="text-[11px] text-obsidian/45 mt-0.5">
                    by @{s.authorName} · {s.age} 岁 · {s.playMode} · {String(s.createdAt || '').slice(0, 10)}
                  </div>
                  {s.auditReason && (
                    <div className="text-[11px] text-rose-600 mt-1">驳回原因：{s.auditReason}</div>
                  )}
                  {s.machineAudit?.reasons?.length > 0 && (
                    <div className="text-[11px] text-amber-600 mt-1">
                      机审提示：{s.machineAudit.reasons.join('；')}
                    </div>
                  )}
                </div>
                <span className="chip !py-1 !text-[11px]">
                  {s.auditStatus === 'pending_review'
                    ? '待审核'
                    : s.auditStatus === 'approved'
                      ? '已上架'
                      : s.auditStatus === 'rejected'
                        ? '已驳回'
                        : '已下架'}
                </span>
                {s.auditStatus === 'pending_review' && (
                  <>
                    <button
                      type="button"
                      data-testid={`admin-approve-${s.id}`}
                      disabled={busy}
                      onClick={() => handleReview(s.id, 'approve')}
                      className="btn-ghost px-3 py-1.5 text-xs disabled:opacity-40"
                    >
                      通过
                    </button>
                    <button
                      type="button"
                      data-testid={`admin-reject-${s.id}`}
                      disabled={busy || !(rejectReasons[s.id] || '').trim()}
                      onClick={() => handleReview(s.id, 'reject')}
                      className="chip !py-1.5 !text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                      title={(rejectReasons[s.id] || '').trim() ? '驳回该投稿' : '请先在下方填写驳回原因'}
                    >
                      驳回
                    </button>
                    <label className="w-full text-[11px] font-bold text-obsidian/60">
                      驳回原因（驳回时必填）
                      <input
                        data-testid={`admin-reason-${s.id}`}
                        value={rejectReasons[s.id] || ''}
                        onChange={e => {
                          const value = e.target.value
                          setRejectReasons(prev => ({ ...prev, [s.id]: value }))
                        }}
                        placeholder="如：年龄设定不合规 / 含导流内容"
                        className="mt-1.5 w-full rounded-xl bg-surface border border-black/[0.08] px-3.5 py-2.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                      />
                    </label>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      ) : tab === '举报处理' ? (
        <div className="bg-white rounded-3xl border border-black/[0.06] overflow-hidden">
          <div className="p-5 border-b border-black/[0.06] font-bold text-obsidian">
            举报处理（{reports.filter(r => r.status === 'pending').length} 条待处理）
          </div>
          {reports.length === 0 ? (
            <div className="p-6 text-xs text-obsidian/45">暂无举报记录。</div>
          ) : (
            reports.map(r => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 p-4 border-b border-black/[0.05] last:border-b-0">
                <div className="flex-1 min-w-[180px]">
                  <div className="text-sm font-bold text-obsidian">
                    {REPORT_REASON_LABELS[r.reasonType] || r.reasonType}
                  </div>
                  <div className="text-[11px] text-obsidian/45 mt-0.5 font-mono">
                    {r.personaId} · {String(r.createdAt || '').slice(0, 16)}
                  </div>
                  {r.detail && <div className="text-[11px] text-obsidian/60 mt-1">补充：{r.detail}</div>}
                </div>
                <span className="chip !py-1 !text-[11px]">
                  {r.status === 'pending' ? '待处理' : r.status === 'resolved_keep' ? '已保留' : '已下架'}
                </span>
                {r.status === 'pending' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleResolveReport(r.id, 'keep')}
                      className="btn-ghost px-3 py-1.5 text-xs disabled:opacity-40"
                    >
                      保留
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleResolveReport(r.id, 'takedown')}
                      className="chip !py-1.5 !text-xs disabled:opacity-40"
                    >
                      下架
                    </button>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-black/[0.06] p-5 space-y-5">
          <div className="font-bold text-obsidian">内容配置</div>
          <div>
            <label className="text-[11px] font-bold text-obsidian/60">自定义违禁词（每行一个，命中即机审拦截）</label>
            <textarea
              value={bannedInput}
              onChange={e => setBannedInput(e.target.value)}
              rows={4}
              placeholder="如：私下交易"
              className="mt-1.5 w-full rounded-xl bg-surface border border-black/[0.08] px-3.5 py-2.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-obsidian/60">精选角色 id（每行一个）</label>
            <textarea
              value={featuredInput}
              onChange={e => setFeaturedInput(e.target.value)}
              rows={4}
              placeholder="c1\nc2"
              className="mt-1.5 w-full rounded-xl bg-surface border border-black/[0.08] px-3.5 py-2.5 text-xs font-mono text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-obsidian/70">
            <input
              type="checkbox"
              checked={config?.requireManualReview !== false}
              onChange={e => handleToggleManualReview(e.target.checked)}
              disabled={busy}
              className="accent-plum"
            />
            开启人工审核（关闭后合规投稿直接上架广场）
          </label>
          <button
            type="button"
            data-testid="admin-save-config"
            onClick={handleSaveConfig}
            disabled={busy}
            className="px-4 py-2 rounded-full text-xs font-bold text-white disabled:opacity-40"
            style={{ background: '#080909' }}
          >
            {busy ? '保存中…' : '保存配置'}
          </button>
        </div>
      )}
    </AppShell>
  )
}

const REPORT_REASON_LABELS = {
  underage: '疑似未成年 / 年龄不合规',
  nsfw: '色情露骨内容',
  ooc_abuse: 'OOC / 虐待越界',
  traffic_diversion: '导流 / 站外引流',
  other: '其他问题',
}
