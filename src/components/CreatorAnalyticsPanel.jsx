import React from 'react'
import { fetchCreatorAnalytics } from '../utils/p2Api'
import { SESSION_CHANGED_EVENT } from '../utils/apiClient'
import { useRequireAuth } from './AuthDialog'

const metrics = [['已发布角色', 'totalPersonas', 'publishedCount'], ['累计领用', 'totalUses'], ['近 7 天领用', 'window7dUses', 'uses7d'], ['累计喜欢', 'totalLikes'], ['累计收藏', 'totalSaves'], ['公开资产被复用次数', 'totalAssetClones', 'assetReuseCount']]
const number = value => Number(value || 0).toLocaleString('zh-CN')

export default function CreatorAnalyticsPanel() {
  const requireAuth = useRequireAuth()
  const [data, setData] = React.useState(null)
  const [state, setState] = React.useState('loading')
  const [revision, setRevision] = React.useState(0)
  React.useEffect(() => {
    const onSessionChanged = () => setRevision(value => value + 1)
    window.addEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
    return () => window.removeEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
  }, [])
  React.useEffect(() => {
    let active = true
    setState('loading')
    fetchCreatorAnalytics().then(result => { if (active) { setData(result || {}); setState('ready') } }).catch(error => { if (active) setState(error?.status === 401 ? 'login' : 'error') })
    return () => { active = false }
  }, [revision])
  const personas = data?.items || data?.personas || data?.characters || []
  const assets = data?.assets || data?.assetReuses || []
  return <section className="mb-8 rounded-3xl border border-black/5 bg-white p-4 md:p-6" aria-label="创作者数据"><h2 className="text-xl font-bold text-plum">创作者数据</h2>
    {state === 'loading' ? <p role="status" className="mt-3">数据加载中…</p> : state === 'login' ? <div className="mt-3"><p>登录正式账号后可查看你的作品互动与资产复用统计</p><button type="button" className="mt-2 min-h-[44px] rounded-xl bg-plum px-4 text-white" onClick={() => requireAuth?.({ actionLabel: '查看创作者数据', resume: () => setRevision(v => v + 1) })}>立即登录查看</button></div> : state === 'error' ? <div className="mt-3"><p role="alert">数据暂不可用，请稍后重试。</p><button type="button" className="mt-2 min-h-[44px] rounded-xl bg-plum px-4 text-white" onClick={() => setRevision(v => v + 1)}>重新加载</button></div> : <>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{metrics.map(([label, key, fallback]) => <div key={key} className="rounded-2xl bg-[#f0eefa] p-4"><div className="text-sm text-obsidian/60">{label}</div><div className="mt-1 text-2xl font-black text-plum">{number(data?.summary?.[key] ?? data?.summary?.[fallback] ?? data?.[key] ?? data?.[fallback])}</div></div>)}</div>
      <h3 className="mt-6 font-bold">角色明细</h3><div className="mt-2 space-y-2">{personas.length ? personas.map(item => <div key={item.id} className="min-w-0 break-words rounded-xl border p-3"><strong className="min-w-0 break-words">{item.name || item.title}</strong><div className="mt-1 text-sm text-obsidian/60">领用 {number(item.usesCount)} · 近 7 天 {number(item.window7dUses ?? item.uses7d)} · 喜欢 {number(item.likesCount)} · 收藏 {number(item.savesCount)}</div></div>) : <p className="text-sm text-obsidian/60">暂无角色数据</p>}</div>
      <h3 className="mt-6 font-bold">资产复用明细</h3><div className="mt-2 space-y-2">{assets.length ? assets.map(item => <div key={`${item.kind}-${item.id}`} className="min-w-0 break-words rounded-xl border p-3"><div className="flex min-w-0 flex-wrap items-center gap-2"><strong className="min-w-0 break-words">{item.title || item.name}</strong><span className="min-w-0 break-words rounded bg-[#f0eefa] px-2 py-1 text-xs text-plum">{({ lorebook: '世界书', rulebook: '规则书', stage_template: '舞台模板' })[item.kind] || item.kind || '资产'}</span><span className="min-w-0 break-words text-sm text-obsidian/60">复用 {number(item.clonesCount ?? item.reuseCount ?? item.cloneCount)} 次</span></div></div>) : <p className="text-sm text-obsidian/60">暂无资产复用数据</p>}</div>
    </>}
  </section>
}
