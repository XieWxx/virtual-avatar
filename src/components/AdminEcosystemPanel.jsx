import React from 'react'
import { fetchAdminTagSuggestions, reviewAdminTagSuggestion, fetchAdminMarketAssets, reviewAdminMarketAsset } from '../utils/p2Api'

const tagStatuses = [['pending', '待审核'], ['approved', '已通过'], ['rejected', '已驳回'], ['all', '全部']]
const assetStatuses = [['pending_review', '待审核'], ['approved', '已通过'], ['rejected', '已驳回'], ['takedown', '已下架'], ['all', '全部']]
const kinds = [['all', '全部类型'], ['lorebook', '世界书'], ['rulebook', '规则书'], ['stage_template', '舞台模板']]
const list = value => Array.isArray(value) ? value : value?.items || value?.suggestions || value?.assets || []
const auditLabels = { pending_review: '待审核', pending: '待审核', approved: '已通过', rejected: '已驳回', takedown: '已下架' }

export default function AdminEcosystemPanel({ adminKey, onChanged }) {
  const [view, setView] = React.useState('tags')
  const [tagStatus, setTagStatus] = React.useState('pending')
  const [assetStatus, setAssetStatus] = React.useState('pending_review')
  const [kind, setKind] = React.useState('all')
  const [items, setItems] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [notes, setNotes] = React.useState({})
  const [revision, setRevision] = React.useState(0)
  const options = React.useMemo(() => ({ headers: adminKey ? { 'X-Admin-Key': adminKey } : {} }), [adminKey])
  React.useEffect(() => {
    let active = true
    setLoading(true); setError('')
    const request = view === 'tags' ? fetchAdminTagSuggestions(tagStatus, options) : fetchAdminMarketAssets({ kind, status: assetStatus }, options)
    request.then(data => { if (active) setItems(list(data)) }).catch(err => { if (active) { setItems([]); setError(err?.message || '审核列表加载失败') } }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [view, tagStatus, assetStatus, kind, options, revision])
  const act = async (item, decision) => {
    const reason = (notes[item.id] || '').trim()
    if (view === 'assets' && decision !== 'approve' && !reason) { setError('驳回或下架时请填写原因'); return }
    setBusy(true); setError('')
    try {
      if (view === 'tags') await reviewAdminTagSuggestion(item.id, decision, reason, options)
      else await reviewAdminMarketAsset(item.kind || kind, item.id, decision, reason, options)
      setRevision(value => value + 1)
      onChanged?.()
    } catch (err) { setError(err?.message || '操作失败') } finally { setBusy(false) }
  }
  return <section className="space-y-4" aria-label="社区共创审核"><div className="flex flex-wrap gap-2">{[['tags', '标签共创审核'], ['assets', '公开资产市场审核']].map(([value, label]) => <button key={value} type="button" onClick={() => setView(value)} aria-pressed={view === value} className={`min-h-[44px] rounded-xl px-4 ${view === value ? 'bg-plum text-white' : 'bg-white'}`}>{label}</button>)}</div>
    <div className="flex flex-wrap gap-2"><label className="text-sm">审核状态<select className="ml-2 min-h-[44px] rounded-xl border px-2" value={view === 'tags' ? tagStatus : assetStatus} onChange={event => view === 'tags' ? setTagStatus(event.target.value) : setAssetStatus(event.target.value)}>{(view === 'tags' ? tagStatuses : assetStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{view === 'assets' && <label className="text-sm">资产类型<select className="ml-2 min-h-[44px] rounded-xl border px-2" value={kind} onChange={event => setKind(event.target.value)}>{kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}</div>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-700">{error}</p>}{loading ? <p role="status">加载中…</p> : items.length === 0 ? <p role="status">暂无记录</p> : <div className="space-y-3">{items.map(item => <article key={`${item.kind || view}-${item.id}`} className="min-w-0 break-words rounded-2xl border bg-white p-4"><h3 className="min-w-0 break-words font-bold">{view === 'tags' ? item.tag || item.suggestedTag : item.title || item.name}</h3><p className="mt-1 min-w-0 break-words text-sm text-obsidian/60">{view === 'tags' ? `角色：${item.personaName || item.persona?.name || '未知'} · 票数：${item.votesCount ?? item.voteCount ?? item.votes ?? 0} · 提交者：${item.suggestedByName || item.submitterName || '匿名'}` : `${kinds.find(([value]) => value === item.kind)?.[1] || item.kind || '资产'} · 复用 ${item.clonesCount ?? item.reuseCount ?? item.cloneCount ?? 0} 次 · 作者：${item.authorName || '匿名'}`}</p>{view === 'assets' && <><span className="mt-2 inline-block min-w-0 break-words rounded-full bg-[#f0eefa] px-2 py-1 text-xs text-plum">{auditLabels[item.auditStatus] || item.auditStatus || '状态未知'}</span>{item.auditReason && <p className="mt-2 min-w-0 break-words text-sm text-obsidian/60">审核原因：{item.auditReason}</p>}</>}<label className="mt-3 block text-sm">审核备注或原因<input className="mt-1 min-h-[44px] w-full rounded-xl border px-3" value={notes[item.id] || ''} onChange={event => setNotes(current => ({ ...current, [item.id]: event.target.value }))} /></label><div className="mt-3 flex flex-wrap gap-2"><button disabled={busy} onClick={() => act(item, 'approve')} className="min-h-[44px] rounded-xl bg-emerald-600 px-4 text-white">通过</button><button disabled={busy} onClick={() => act(item, 'reject')} className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-white">驳回</button>{view === 'assets' && <button disabled={busy} onClick={() => act(item, 'takedown')} className="min-h-[44px] rounded-xl bg-slate-700 px-4 text-white">下架</button>}</div></article>)}</div>}
  </section>
}
