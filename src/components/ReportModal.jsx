import React from 'react'
import { apiRequest } from '../utils/apiClient'
import { notify } from './AppFeedbackContext'
import { useRequireAuth } from './AuthDialog'
import CustomSelect from './CustomSelect'

export const REPORT_REASONS = [
  { value: 'underage', label: '疑似未成年人' }, { value: 'nsfw', label: '色情或不当内容' },
  { value: 'ooc_abuse', label: '人设失真或骚扰' }, { value: 'traffic_diversion', label: '恶意引流' }, { value: 'other', label: '其他' },
]

export default function ReportModal({ open, onClose, personaId = '', personaName = '' }) {
  const requireAuth = useRequireAuth(); const dialogRef = React.useRef(null); const triggerRef = React.useRef(null)
  const [reason, setReason] = React.useState('underage'); const [detail, setDetail] = React.useState(''); const [error, setError] = React.useState(''); const [submitting, setSubmitting] = React.useState(false)
  React.useEffect(() => { if (!open) return; triggerRef.current = document.activeElement; setError(''); const timer = setTimeout(() => dialogRef.current?.querySelector('[role="combobox"], textarea, input, button:not(.auth-close)')?.focus(), 0); const key = e => { if (e.key === 'Escape' && !e.defaultPrevented) onClose?.() }; document.addEventListener('keydown', key); return () => { clearTimeout(timer); document.removeEventListener('keydown', key) } }, [open, onClose])
  React.useEffect(() => { setError(''); setSubmitting(false) }, [personaId])
  const close = (force = false) => { if (submitting && !force) return; onClose?.(); setTimeout(() => triggerRef.current?.focus?.(), 0) }
  if (!open) return null
  const submit = e => { e.preventDefault(); if (!personaId) return setError('该角色暂未关联服务端记录，无法提交举报'); if (detail.length > 500) return setError('补充说明最多 500 字。'); if (submitting) return; requireAuth?.({ actionLabel: '提交举报', contextKey: window.location.pathname + window.location.search, resume: async () => { setSubmitting(true); setError(''); try { const res = await apiRequest('/api/reports', { method: 'POST', body: { personaId, reasonType: reason, detail } }); notify({ kind: 'success', message: `举报已提交，编号：${res.reportId || '已生成'}` }); close(true) } catch (err) { setError(err.status === 429 ? '请求过于频繁，请稍后重试。' : err.offline ? '当前离线，举报未提交。' : err.message || '举报提交失败') } finally { setSubmitting(false) } } }) }
  return <div className="auth-dialog-backdrop" role="presentation" onMouseDown={e => e.target === e.currentTarget && close()}><div ref={dialogRef} className="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="report-title"><button type="button" className="ui-icon-action auth-close" onClick={close} aria-label="关闭">×</button><h2 id="report-title">举报内容{personaName ? `：${personaName}` : ''}</h2><form onSubmit={submit} className="space-y-3 mt-4"><CustomSelect value={reason} onChange={setReason} options={REPORT_REASONS} disabled={submitting} ariaLabel="举报原因" portalContainer={dialogRef.current} /><textarea className="w-full rounded-xl border p-3" maxLength={500} rows={4} placeholder="补充说明（可选，最多 500 字）" value={detail} onChange={e => setDetail(e.target.value)} />{!personaId && <p role="status">该角色暂未关联服务端记录，无法提交举报</p>}<button disabled={!personaId || submitting} className="ui-action min-h-[44px] w-full rounded-xl bg-plum text-white font-bold">{submitting ? '提交中…' : '提交举报'}</button></form>{error && <p role="alert">{error}</p>}</div></div>
}
