import React from 'react'
import { BACKEND_STATE_EVENT, bootstrapFromApi, checkBackendHealth } from '../utils/apiClient'
export const FEEDBACK_EVENT = 'guanwo:feedback'
export function notify(detail) { window.dispatchEvent(new CustomEvent(FEEDBACK_EVENT, { detail })) }
const toastStyle = { position: 'relative', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 12px 16px', margin: 8, borderRadius: 14, background: '#fff', color: '#33264d', boxShadow: '0 8px 24px rgba(82,55,130,.16)', border: '1px solid rgba(124,92,255,.16)' }
export function AppFeedbackProvider({ children }) {
  const [state, setState] = React.useState(() => navigator.onLine === false ? 'browser-offline' : 'pending')
  const [hidden, setHidden] = React.useState(false)
  const [wasOffline, setWasOffline] = React.useState(false)
  const [toasts, setToasts] = React.useState([])
  const checkSeqRef = React.useRef(0)
  const disposedRef = React.useRef(false)
  React.useEffect(() => {
    disposedRef.current = false
    const backend = e => {
      checkSeqRef.current += 1
      const online = Boolean(e.detail?.online)
      setState(prev => {
        if (online) {
          setHidden(false)
          setWasOffline(false)
          return 'online'
        }
        if (prev === 'online' || prev === 'pending') setHidden(false)
        setWasOffline(true)
        return 'backend-unreachable'
      })
    }
    const offline = () => {
      checkSeqRef.current += 1
      setWasOffline(true)
      setHidden(false)
      setState('browser-offline')
    }
    const online = async () => {
      const seq = ++checkSeqRef.current
      setState('checking')
      const result = await checkBackendHealth()
      if (disposedRef.current || checkSeqRef.current !== seq) return
      if (navigator.onLine === false) {
        setWasOffline(true)
        setHidden(false)
        setState('browser-offline')
        return
      }
      setState(result.ok ? 'online' : 'backend-unreachable')
      if (result.ok) {
        setHidden(false)
        setWasOffline(false)
      } else {
        setWasOffline(true)
      }
    }
    const toast = e => {
      const item = e.detail || {}
      setToasts(v => {
        const old = v.find(x => x.message === item.message)
        return [...v.filter(x => x.message !== item.message), { id: old?.id || `${Date.now()}-${Math.random()}`, kind: 'info', duration: item.kind === 'error' ? 0 : 4500, ...item }].slice(-4)
      })
    }
    window.addEventListener(BACKEND_STATE_EVENT, backend)
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    window.addEventListener(FEEDBACK_EVENT, toast)
    return () => {
      disposedRef.current = true
      checkSeqRef.current += 1
      window.removeEventListener(BACKEND_STATE_EVENT, backend)
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
      window.removeEventListener(FEEDBACK_EVENT, toast)
    }
  }, [])
  React.useEffect(() => {
    const timers = toasts.filter(t => t.duration > 0).map(t => setTimeout(() => setToasts(v => v.filter(x => x.id !== t.id)), t.duration))
    return () => timers.forEach(clearTimeout)
  }, [toasts])
  const retry = async () => {
    const seq = ++checkSeqRef.current
    setHidden(false)
    setWasOffline(true)
    setState('checking')
    const result = await checkBackendHealth()
    if (disposedRef.current || checkSeqRef.current !== seq) return
    if (navigator.onLine === false) {
      setState('browser-offline')
      return
    }
    setState(result.ok ? 'online' : 'backend-unreachable')
    if (result.ok) {
      setHidden(false)
      setWasOffline(false)
      bootstrapFromApi().catch(() => {})
    }
  }
  const networkMessage = state === 'browser-offline' ? '当前离线' : state === 'checking' ? '正在检查服务…' : '平台服务暂时不可达'
  const showBanner = !hidden && (state === 'browser-offline' || state === 'backend-unreachable' || (state === 'checking' && wasOffline))
  return <><div className="app-feedback" style={{ position: 'fixed', inset: '12px 12px auto', zIndex: 1000, pointerEvents: 'none' }}>{showBanner && <div className="app-network" role="status" aria-live="polite" style={{ ...toastStyle, justifyContent: 'space-between', pointerEvents: 'auto' }}><span>{networkMessage}</span><span style={{ display: 'flex', gap: 8 }}><button className="ui-action" style={{ minWidth: 44, minHeight: 44 }} onClick={retry}>重试连接</button><button className="ui-action" style={{ minWidth: 44, minHeight: 44 }} onClick={() => setHidden(true)}>关闭</button></span></div>}<div className="app-toasts">{toasts.map(t => <div key={t.id} className={`app-toast app-toast--${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'} style={{ ...toastStyle, pointerEvents: 'auto' }}><span style={{ flex: 1 }}>{t.message}</span>{t.action && <button className="ui-action" style={{ minHeight: 44 }} onClick={t.action.onClick}>{t.action.label}</button>}<button className="ui-icon-action" style={{ minWidth: 44, minHeight: 44 }} aria-label="关闭通知" onClick={() => setToasts(v => v.filter(x => x.id !== t.id))}>×</button></div>)}</div></div>{children}</>
}
export function useAppFeedback() { return { notify } }
