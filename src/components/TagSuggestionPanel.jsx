import React from 'react'
import { TAG_GROUPS, TAG_CATALOG } from '../data/tagCatalog'
import { fetchTagSuggestions, submitTagSuggestion, voteTagSuggestion, reviewTagSuggestion } from '../utils/p2Api'
import { getSessionToken, isOfflineError } from '../utils/apiClient'
import { useRequireAuth } from './AuthDialog'
import { notify } from './AppFeedbackContext'

const actionClass = 'min-h-[44px] rounded-xl px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#6a4bd0] disabled:opacity-50'

export default function TagSuggestionPanel({ personaId, existingTags = [], onTagsUpdated }) {
  const requireAuth = useRequireAuth()
  const [data, setData] = React.useState({ items: [], isAuthor: false })
  const [tag, setTag] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const [notes, setNotes] = React.useState({})
  const onUpdated = React.useRef(onTagsUpdated)
  React.useEffect(() => { onUpdated.current = onTagsUpdated }, [onTagsUpdated])
  const load = React.useCallback(async () => {
    try {
      const result = await fetchTagSuggestions(personaId)
      setData({ items: Array.isArray(result?.items) ? result.items : [], isAuthor: Boolean(result?.isAuthor) })
      setError('')
    } catch (err) { setError(isOfflineError(err) ? '当前离线，暂无法提交标签建议' : (err.message || '标签加载失败')) }
  }, [personaId])
  React.useEffect(() => { load() }, [load])
  const handleError = err => {
    if (err?.status === 401) return false
    const message = isOfflineError(err) ? '当前离线，暂无法提交标签建议' : err?.status === 422 ? (err.message || '标签不符合内容规范') : (err.message || '操作失败，请重试')
    setError(message)
    notify({ kind: 'error', message })
    return true
  }
  const authenticated = (label, action) => {
    if (!getSessionToken()) { requireAuth?.({ actionLabel: label, resume: action }); return }
    action()
  }
  const submit = async value => {
    const clean = value.trim()
    if (!clean || clean.length > 24 || busy) return
    setBusy('submit')
    try {
      const result = await submitTagSuggestion(personaId, clean)
      setTag('')
      setOpen(false)
      await load()
      if (result?.autoApproved) onUpdated.current?.()
      notify({ kind: 'success', message: result?.autoApproved ? '标签已满 5 票并自动生效' : TAG_CATALOG.includes(clean) ? '标签建议已提交，满 5 票自动上墙' : '自定义标签已提交审核' })
    } catch (err) { if (err?.status === 401) requireAuth?.({ actionLabel: '建议标签', resume: () => submit(clean) }); else handleError(err) }
    finally { setBusy('') }
  }
  const vote = async item => {
    if (busy) return
    setBusy(item.id)
    try {
      const result = await voteTagSuggestion(item.id, !item.votedByMe)
      await load()
      if (result?.autoApproved) onUpdated.current?.()
    } catch (err) { if (err?.status === 401) requireAuth?.({ actionLabel: '参与投票', resume: () => vote(item) }); else handleError(err) }
    finally { setBusy('') }
  }
  const review = async (item, decision) => {
    if (busy) return
    setBusy(item.id)
    try {
      await reviewTagSuggestion(item.id, decision, notes[item.id] || '')
      await load()
      if (decision === 'approve') onUpdated.current?.()
      notify({ kind: 'success', message: decision === 'approve' ? '已采纳标签' : '已驳回标签' })
    } catch (err) { if (err?.status === 401) requireAuth?.({ actionLabel: '审核标签', resume: () => review(item, decision) }); else handleError(err) }
    finally { setBusy('') }
  }
  const effective = [...new Set([...existingTags, ...data.items.filter(item => item.status === 'approved').map(item => item.tag)].filter(Boolean))]
  const pending = data.items.filter(item => item.status === 'pending')
  return <section aria-labelledby="tag-suggestion-title" className="rounded-2xl border border-[#ece8fa] bg-[#f0eefa] p-4 text-[#33264d] md:p-5">
    <h3 id="tag-suggestion-title" className="text-lg font-bold">角色标签共创</h3>
    <p className="mt-1 text-sm text-[#6a4bd0]">一起补充更贴切的角色标签</p>
    <h4 className="mt-4 font-semibold">已生效标签</h4>
    <div className="mt-2 flex flex-wrap gap-2">{effective.length ? effective.map(value => <span key={value} className="rounded-full bg-white px-3 py-1.5 text-sm">{value}</span>) : <span className="text-sm">暂无标签</span>}</div>
    <h4 className="mt-5 font-semibold">待共创投票</h4>
    {pending.length ? <ul className="mt-2 space-y-3">{pending.map(item => <li key={item.id} className="rounded-xl bg-white p-3"><div className="flex flex-wrap items-center gap-2"><strong>{item.tag}</strong><span className="text-xs text-[#6a4bd0]">{item.isCatalog ? '白名单标签' : '自定义标签'}</span><span className="text-xs opacity-70">建议人：{item.suggestedByName || '匿名'} · {item.votesCount || 0} 票</span></div><div className="mt-2 flex flex-wrap gap-2"><button type="button" className={`${actionClass} bg-[#ece8fa] text-[#6a4bd0]`} aria-pressed={Boolean(item.votedByMe)} disabled={busy === item.id} onClick={() => authenticated('参与投票', () => vote(item))}>{item.votedByMe ? '取消投票' : '投票'}</button>{data.isAuthor && <><button type="button" className={`${actionClass} bg-[#6a4bd0] text-white`} disabled={busy === item.id} onClick={() => authenticated('审核标签', () => review(item, 'approve'))}>采纳</button><button type="button" className={`${actionClass} bg-[#ece8fa] text-[#6a4bd0]`} disabled={busy === item.id} onClick={() => authenticated('审核标签', () => review(item, 'reject'))}>驳回</button></>}</div>{data.isAuthor && <input aria-label={`审核备注：${item.tag}`} className="mt-2 min-h-[44px] w-full rounded-xl border border-[#ece8fa] px-3 text-sm" value={notes[item.id] || ''} onChange={event => setNotes(current => ({ ...current, [item.id]: event.target.value }))} placeholder="审核备注（可选）" />}</li>)}</ul> : <p className="mt-2 text-sm">暂无待投票标签</p>}
    <button type="button" className={`${actionClass} mt-5 bg-[#6a4bd0] text-white`} aria-expanded={open} onClick={() => setOpen(value => !value)}>建议新标签</button>
    {open && <div className="mt-3 rounded-xl bg-white p-3"><p className="text-sm">白名单标签满 5 票自动上墙；自定义标签提交后需审核。</p>{Object.entries(TAG_GROUPS).map(([group, values]) => <div key={group} className="mt-3"><h5 className="text-sm font-semibold">{group}</h5><div className="mt-1 flex flex-wrap gap-2">{values.map(value => <button key={value} type="button" className={`${actionClass} bg-[#ece8fa] text-[#6a4bd0]`} disabled={Boolean(busy) || effective.includes(value)} onClick={() => authenticated('建议标签', () => submit(value))}>{value}</button>)}</div></div>)}<form className="mt-4 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); authenticated('建议标签', () => submit(tag)) }}><input aria-label="自定义标签" maxLength={24} className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#ece8fa] px-3" placeholder="自定义标签（最多 24 字）" value={tag} onChange={event => setTag(event.target.value)} /><button type="submit" disabled={Boolean(busy) || !tag.trim()} className={`${actionClass} bg-[#6a4bd0] text-white`}>提交审核</button></form></div>}
    {error && <p role="status" className="mt-3 text-sm text-[#6a4bd0]">{error}</p>}
  </section>
}
