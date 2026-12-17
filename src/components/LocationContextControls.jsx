import React from 'react'
import { browserLocation, formatLocationContext, getLocationContext, LOCATION_CONTEXT_EVENT, resolveLocation, searchLocations, setLocationContext, weatherLabel } from '../utils/locationWeather'
import { SESSION_CHANGED_EVENT } from '../utils/apiClient'

export default function LocationContextControls({ character, onContextChange }) {
  const [context, setContext] = React.useState(getLocationContext)
  const [query, setQuery] = React.useState('')
  const [results, setResults] = React.useState([])
  const [busy, setBusy] = React.useState(false)
  const [status, setStatus] = React.useState('')
  React.useEffect(() => {
    const sync = () => setContext(getLocationContext())
    window.addEventListener(LOCATION_CONTEXT_EVENT, sync)
    window.addEventListener(SESSION_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(LOCATION_CONTEXT_EVENT, sync); window.removeEventListener(SESSION_CHANGED_EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])
  React.useEffect(() => { onContextChange?.(context) }, [context, onContextChange])
  React.useEffect(() => {
    if (!context.enabled || !context.location || Date.now() - Number(context.weatherFetchedAt || 0) < 60 * 60 * 1000) return
    let active = true
    resolveLocation(context.location).then(next => {
      if (active) setContext(setLocationContext(next))
    }).catch(() => { if (active) setStatus('天气暂时无法更新，仍可继续互动') })
    return () => { active = false }
  }, [context.enabled, context.location, context.weatherFetchedAt])
  if (character?.playMode !== '长期陪伴') return null
  const apply = async location => {
    setBusy(true); setStatus('正在获取天气…')
    try {
      const next = setLocationContext(await resolveLocation(location))
      setContext(next); setResults([]); setStatus(`已使用「${location.name || '当前位置'}」的实时天气`)
    } catch (error) { setStatus(error.message || '天气获取失败，请稍后重试') }
    finally { setBusy(false) }
  }
  const locate = async () => {
    setBusy(true); setStatus('正在请求浏览器定位…')
    try { await apply(await browserLocation()) } catch (error) { setBusy(false); setStatus(error.message) }
  }
  const search = async () => {
    if (!query.trim()) { setStatus('请输入城市或地区名称'); return }
    setBusy(true); setStatus('正在搜索地区…')
    try { setResults(await searchLocations(query)); setStatus('请选择一个地区') } catch (error) { setStatus(error.message) } finally { setBusy(false) }
  }
  const toggle = event => {
    const next = setLocationContext({ ...context, enabled: event.target.checked, error: '' })
    setContext(next)
  }
  return <div className="mt-3 rounded-2xl border border-plum/15 bg-lavender/35 p-3 text-xs" data-testid="location-context-controls">
    <label className="flex items-center gap-2 font-bold text-obsidian cursor-pointer">
      <input type="checkbox" checked={Boolean(context.enabled)} onChange={toggle} className="accent-plum" />
      代入我所在地区的时间和天气
      <span className="font-normal text-obsidian/50">默认关闭 · 仅长期陪伴</span>
    </label>
    {context.enabled && <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={locate} className="chip !py-1.5 !px-2.5">使用浏览器定位</button>
        <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search() }} placeholder="手动输入城市，如杭州" className="min-w-[150px] flex-1 rounded-full border border-black/[0.08] bg-white px-3 py-1.5 outline-none" />
        <button type="button" disabled={busy} onClick={search} className="chip !py-1.5 !px-2.5">搜索地区</button>
      </div>
      {results.length > 0 && <div className="flex flex-wrap gap-1.5">{results.map(item => <button type="button" key={`${item.latitude}-${item.longitude}`} onClick={() => apply({ latitude: item.latitude, longitude: item.longitude, name: [item.name, item.admin1, item.country].filter(Boolean).join(' · ') })} className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold border border-black/[0.06]">{item.name}{item.admin1 ? ` · ${item.admin1}` : ''}</button>)}</div>}
      {context.location && context.weather && <div className="text-obsidian/65">已启用：{context.location.name} · {weatherLabel(context.weather.code)} · {context.weather.temperature}{context.weather.unit}</div>}
      {status && <div className="text-obsidian/55">{status}</div>}
    </div>}
    {context.enabled && <div className="mt-1 text-[10px] text-obsidian/45">关闭后不向互动或复制设定注入地区时间天气；拒绝定位或离线时可手动选择，天气获取失败不会阻断聊天。</div>}
  </div>
}

export { formatLocationContext }
