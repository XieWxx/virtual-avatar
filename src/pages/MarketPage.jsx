import React from 'react'
import { Link } from 'react-router-dom'
import { AppShell, PageHead } from '../components'
import { useRequireAuth } from '../components/AuthDialog'
import { notify } from '../components/AppFeedbackContext'
import { getSessionToken } from '../utils/apiClient'
import { syncAllAssetsFromApi } from '../utils/assets'
import { fetchMarketAssets, fetchMarketAssetDetail, cloneMarketAsset } from '../utils/p2Api'

const kinds = { all: '全部', lorebook: '世界书', rulebook: '规则书', stage_template: '舞台模板' }
const button = 'min-h-[44px] rounded-xl border border-plum/25 px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-plum'
const listOf = value => Array.isArray(value) ? value : []
const display = value => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value)

export default function MarketPage() {
  const requireAuth = useRequireAuth()
  const [kind, setKind] = React.useState('all')
  const [sort, setSort] = React.useState('popular')
  const [query, setQuery] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [items, setItems] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [selected, setSelected] = React.useState(null)
  const [detail, setDetail] = React.useState(null)
  const [detailBusy, setDetailBusy] = React.useState(false)
  const [detailError, setDetailError] = React.useState('')
  const [cloneBusy, setCloneBusy] = React.useState(false)
  const [rename, setRename] = React.useState('')
  const [cloned, setCloned] = React.useState(false)
  const [clonedAsset, setClonedAsset] = React.useState(null)
  const triggerRef = React.useRef(null)
  const closeBtnRef = React.useRef(null)
  const dialogRef = React.useRef(null)
  const revision = React.useRef(0)
  const refresh = React.useCallback(async () => {
    const current = ++revision.current
    setLoading(true); setError('')
    try {
      const result = await fetchMarketAssets({ kind, q: search, sort })
      if (current === revision.current) setItems(listOf(result?.items || result?.assets || result))
    } catch (err) { if (current === revision.current) setError(err?.message || '市场暂时无法连接，请稍后重试。') }
    finally { if (current === revision.current) setLoading(false) }
  }, [kind, search, sort])
  React.useEffect(() => { refresh() }, [refresh])
  const closeDetail = () => { setSelected(null); setRename(''); requestAnimationFrame(() => triggerRef.current?.focus()) }
  React.useEffect(() => {
    if (!selected) return
    closeBtnRef.current?.focus()
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); closeDetail(); return }
      if (event.key !== 'Tab') return
      const focusable = [...(dialogRef.current?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || [])].filter(node => node.getClientRects().length)
      if (!focusable.length) { event.preventDefault(); dialogRef.current?.focus(); return }
      const first = focusable[0], last = focusable[focusable.length - 1]
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selected])
  const openDetail = async item => {
    triggerRef.current = document.activeElement; setSelected(item); setDetail(null); setDetailError(''); setDetailBusy(true); setRename(''); setCloned(false)
    try { const result = await fetchMarketAssetDetail(item.kind, item.id); setDetail(result?.item || result?.asset || result) }
    catch (err) { setDetailError(err?.message || '详情加载失败，请重试。') }
    finally { setDetailBusy(false) }
  }
  const clone = (item, customName = '') => {
    const run = async () => {
      if (cloneBusy) return
      setCloneBusy(true)
      try {
        const res = await cloneMarketAsset(item.kind, item.id, customName || undefined)
        setClonedAsset({ kind: item.kind, id: res?.item?.id, sourceKind: item.kind, sourceId: item.id, title: res?.item?.title || customName || item.title })
        await syncAllAssetsFromApi()
        setItems(old => old.map(row => row.kind === item.kind && row.id === item.id ? { ...row, clonesCount: Number(row.clonesCount || 0) + 1 } : row))
        setSelected(old => old?.kind === item.kind && old?.id === item.id ? { ...old, clonesCount: Number(old.clonesCount || 0) + 1 } : old)
        setCloned(true)
        notify({ kind: 'success', message: '已复用到我的资产，可前往创作工坊挂载使用' })
      } catch (err) { notify({ kind: 'error', message: err?.message || '复用失败，请稍后重试。' }) }
      finally { setCloneBusy(false) }
    }
    if (!getSessionToken()) requireAuth({ actionLabel: '复用公开资产', resume: run })
    else run()
  }
  const data = detail || selected
  const workshopUrl = clonedAsset?.id ? `/app/workshop?marketKind=${encodeURIComponent(clonedAsset.kind)}&clonedId=${encodeURIComponent(clonedAsset.id)}` : '/app/workshop'
  return <AppShell><main className="mx-auto max-w-6xl px-4 pb-16"><PageHead title="公开资产市场" subtitle="浏览创作者公开的世界书、规则书与舞台模板，一键复用到我的资产并保留原作者署名" />
    <form className="mb-5 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); setSearch(query.trim()) }}><label className="sr-only" htmlFor="market-search">搜索公开资产</label><input id="market-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索标题、简介或作者" className="min-h-[44px] min-w-0 flex-1 rounded-xl border px-4" /><button className={button}>搜索</button><button type="button" className={button} onClick={refresh}>刷新</button></form>
    <div className="mb-3 flex flex-wrap gap-2" aria-label="资产类型">{Object.entries(kinds).map(([key, label]) => <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)} className={`${button} ${kind === key ? 'bg-plum text-white' : 'bg-white'}`}>{label}</button>)}</div>
    <div className="mb-6 flex flex-wrap gap-2" aria-label="排序方式">{[['popular', '最多复用'], ['new', '最新上架']].map(([key, label]) => <button key={key} type="button" aria-pressed={sort === key} onClick={() => setSort(key)} className={`${button} ${sort === key ? 'bg-plum text-white' : 'bg-white'}`}>{label}</button>)}</div>
    {clonedAsset && <p role="status" className="mb-4 min-w-0 break-words rounded-xl bg-lavender/30 p-4">已复用：{clonedAsset.title} <Link className="text-plum underline" to={workshopUrl}>前往创作工坊</Link></p>}
    {error && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4">{error} {items.length > 0 && '下方显示上次加载的资产。'}</p>}
    {loading ? <p role="status">正在加载公开资产…</p> : items.length === 0 ? <p className="rounded-2xl bg-white p-8 text-center">{error ? '当前无法加载市场，请检查网络后重试。' : '暂无符合条件的公开资产。'}</p> : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{items.map(item => <article key={`${item.kind}-${item.id}`} className="flex min-w-0 flex-col break-words rounded-2xl border bg-white p-5 shadow-sm"><span className="w-fit rounded-full bg-lavender px-3 py-1 text-xs font-bold text-plum">{kinds[item.kind] || item.kind}</span><h2 className="mt-3 text-lg font-bold">{item.title}</h2><p className="mt-2 flex-1 text-sm text-obsidian/70">{item.description || '作者暂未填写简介。'}</p><p className="mt-4 text-xs text-obsidian/60">作者：{item.authorName || '匿名创作者'} · 已复用 {Number(item.clonesCount || 0)} 次</p><p className="mt-2 text-xs text-obsidian/60">{item.kind === 'lorebook' ? `条目数：${item.summary?.entryCount ?? item.entriesCount ?? listOf(item.entries).length}` : item.kind === 'rulebook' ? `指标/规则数：${(item.summary?.meterCount ?? 0) + (item.summary?.ruleCount ?? 0) || item.rulesCount || 0}` : `世界观：${item.summary?.worldview || item.worldview || '未填写'}${item.summary?.subScene ? ` · 子场景：${item.summary.subScene}` : ''}`}</p><div className="mt-4 flex flex-wrap gap-2"><button type="button" className={button} onClick={() => openDetail(item)}>预览详情</button><button type="button" disabled={cloneBusy} className={`${button} bg-plum text-white disabled:opacity-50`} onClick={() => clone(item, '')}>一键复用</button>{clonedAsset?.id && clonedAsset.sourceKind === item.kind && clonedAsset.sourceId === item.id && <Link className={button} to={workshopUrl}>前往创作工坊</Link>}</div></article>)}</div>}
    {selected && <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-2 sm:items-center" onMouseDown={event => { if (event.target === event.currentTarget) closeDetail() }}><section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="market-detail-title" className="max-h-[90vh] w-full min-w-0 max-w-2xl overflow-y-auto break-words rounded-2xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><span className="text-xs font-bold text-plum">{kinds[selected.kind] || selected.kind}</span><h2 id="market-detail-title" className="text-xl font-bold">{selected.title}</h2><p className="text-sm">作者：{selected.authorName || '匿名创作者'} · 已复用 {selected.clonesCount || 0} 次</p></div><button ref={closeBtnRef} type="button" className={button} onClick={closeDetail} aria-label="关闭详情">关闭</button></div>
      {detailBusy ? <p role="status" className="py-8">正在加载详情…</p> : detailError ? <p role="alert" className="py-8">{detailError}<button type="button" className={button} onClick={() => openDetail(selected)}>重试</button></p> : <div className="my-5 space-y-4 text-sm"><p>{data.description || '暂无简介。'}</p>{selected.kind === 'lorebook' && <div><h3 className="font-bold">世界书条目</h3>{listOf(data.entries).map((entry, index) => <div key={entry.id || index} className="mt-2 rounded-xl bg-lavender/30 p-3"><h4 className="font-semibold">{entry.title || `条目 ${index + 1}`}</h4><p>关键词：{display(entry.keywords) || '无'}</p><p className="min-w-0 whitespace-pre-wrap break-words">{entry.content}</p></div>)}</div>}{selected.kind === 'rulebook' && <><div><h3 className="font-bold">规则指标</h3>{listOf(data.rules?.meters).map((meter, index) => <p key={index}>{meter.name}：{meter.min}–{meter.max} {display(meter.thresholds)}</p>)}{listOf(data.rules?.compositeRules).map((rule, index) => <p key={index}>{rule.name}：{display(rule.instruction)}</p>)}</div><div><h3 className="font-bold">种子规则</h3>{listOf(data.rules?.rules).map((rule, index) => <div key={rule.id || index} className="mt-2"><h4 className="font-semibold">{rule.title || `规则 ${index + 1}`}</h4><p className="min-w-0 whitespace-pre-wrap break-words">{display(rule.content)}</p></div>)}</div><div><h3 className="font-bold">生成建议</h3>{Object.entries(data.generationHints || {}).map(([key, value]) => <p key={key}>{key}：{display(value)}</p>)}</div></>}{selected.kind === 'stage_template' && <div><h3 className="font-bold">舞台设定</h3><p>世界观：{data.worldview || '未填写'}</p><p>子场景：{data.subScene || '未填写'}</p><p>道具清单：{display(data.props || data.content?.props || data.content?.customProps) || '未填写'}</p>{data.content?.opening && <p className="min-w-0 whitespace-pre-wrap break-words">开场白：{display(data.content.opening)}</p>}{data.content?.languageRule && <p className="min-w-0 whitespace-pre-wrap break-words">语言规则：{display(data.content.languageRule)}</p>}</div>}</div>}
      <label className="block text-sm font-semibold">复用后名称（可选）<input value={rename} onChange={event => setRename(event.target.value)} className="mt-2 min-h-[44px] w-full rounded-xl border px-3" placeholder="留空则沿用原名" /></label><div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={cloneBusy} className={`${button} bg-plum text-white disabled:opacity-50`} onClick={() => clone(selected, rename.trim())}>{cloneBusy ? '复用中…' : '复用到我的资产'}</button>{cloned && <><Link className={button} to={workshopUrl}>前往创作工坊</Link><Link className={button} to="/app/mine?section=assets">查看我的资产</Link></>}</div></section></div>}
  </main></AppShell>
}
