import React from 'react'
import { Link } from 'react-router-dom'
import { AppShell, PageHead } from '../components'
import { fetchRankings } from '../utils/p2Api'

const windows = [['7d', '7天'], ['30d', '30天'], ['all', '总榜']]
const sorts = [['hot', '综合热度'], ['likes', '喜欢最多'], ['saves', '收藏最多'], ['uses', '领用最多']]
const number = value => Number(value || 0).toLocaleString('zh-CN')

export default function RankingsPage() {
  const [windowValue, setWindowValue] = React.useState('7d')
  const [sort, setSort] = React.useState('hot')
  const [items, setItems] = React.useState([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')
  const [revision, setRevision] = React.useState(0)
  React.useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    fetchRankings({ window: windowValue, sort, limit: 30 }).then(data => {
      if (active) setItems(Array.isArray(data) ? data : data?.items || data?.rankings || [])
    }).catch(err => { if (active) { setItems([]); setError(err?.offline ? '当前离线，榜单暂不可用。' : '榜单加载失败，请稍后重试。') } }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [windowValue, sort, revision])
  return <AppShell><section className="py-8"><PageHead title="热度榜单" subtitle="按时间窗与互动维度发现最受欢迎的角色" />
    <div className="mb-5 flex flex-wrap gap-3"><div role="group" aria-label="时间窗" className="flex flex-wrap gap-2">{windows.map(([value, label]) => <button key={value} type="button" aria-pressed={windowValue === value} onClick={() => setWindowValue(value)} className={`min-h-[44px] rounded-xl px-4 font-semibold ${windowValue === value ? 'bg-plum text-white' : 'bg-white'}`}>{label}</button>)}</div><div role="group" aria-label="排序" className="flex flex-wrap gap-2">{sorts.map(([value, label]) => <button key={value} type="button" aria-pressed={sort === value} onClick={() => setSort(value)} className={`min-h-[44px] rounded-xl px-4 font-semibold ${sort === value ? 'bg-plum text-white' : 'bg-white'}`}>{label}</button>)}</div></div>
    {loading ? <p role="status">榜单加载中…</p> : error ? <div className="rounded-2xl bg-amber-50 p-4"><p role="alert" className="break-words">{error}</p><button type="button" className="mt-2 min-h-[44px] rounded-xl bg-plum px-4 text-white" onClick={() => setRevision(value => value + 1)}>重试</button></div> : items.length === 0 ? <p role="status">暂无上榜角色</p> : <ol className="space-y-3">{items.map((item, index) => <li key={item.id}><Link to={`/app/char/${encodeURIComponent(item.id)}`} className="flex min-h-[88px] items-center gap-3 rounded-2xl border border-black/5 bg-white p-3 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-plum"><span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full font-black ${index < 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100'}`}>{index + 1}</span><span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-violet-200 to-pink-200" style={item.grad ? { background: item.grad } : undefined}>{item.coverImage || item.cover || item.avatar ? <img src={item.coverImage || item.cover || item.avatar} alt="" className={`h-full w-full ${item.isCustomCover ? 'object-cover' : 'object-contain p-1'}`} loading="lazy" /> : <span aria-hidden="true" className="text-2xl">{item.name?.[0] || '角'}</span>}</span><span className="min-w-0 flex-1 break-words"><strong className="block min-w-0 break-words">{item.name || '未命名角色'}</strong><span className="block min-w-0 break-words text-xs text-obsidian/60">{[item.category, item.playMode, ...(Array.isArray(item.tags) ? item.tags.slice(0, 2) : [])].filter(Boolean).join(' · ')}</span><span className="mt-1 flex flex-wrap gap-x-3 text-xs text-obsidian/70"><span>近窗领用 {number(item.windowUses)}</span><span>喜欢 {number(item.likesCount)}</span><span>收藏 {number(item.savesCount)}</span><span>累计领用 {number(item.usesCount)}</span></span></span></Link></li>)}</ol>}
  </section></AppShell>
}
