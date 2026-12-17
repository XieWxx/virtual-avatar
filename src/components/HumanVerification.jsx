import React from 'react'

const TEST_SITE_KEY = '1x00000000000000000000AA'
const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || (import.meta.env.DEV ? TEST_SITE_KEY : '')
let loader

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!loader) loader = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => resolve(window.turnstile)
    script.onerror = () => reject(new Error('验证组件加载失败，请检查网络'))
    document.head.appendChild(script)
  })
  return loader
}

export default function HumanVerification({ onToken, resetKey = 0 }) {
  const container = React.useRef(null)
  const callback = React.useRef(onToken)
  const [error, setError] = React.useState('')
  callback.current = onToken

  React.useEffect(() => {
    if (!siteKey) { setError('人机验证尚未配置，请联系站点管理员'); return }
    let active = true
    let widgetId
    callback.current('')
    loadTurnstile().then(turnstile => {
      if (!active || !container.current || !turnstile) return
      widgetId = turnstile.render(container.current, {
        sitekey: siteKey,
        callback: token => callback.current(token),
        'expired-callback': () => callback.current(''),
        'error-callback': () => { callback.current(''); setError('验证失败，请重试') },
      })
    }).catch(e => { if (active) setError(e.message) })
    return () => {
      active = false
      callback.current('')
      if (widgetId !== undefined) window.turnstile?.remove(widgetId)
    }
  }, [resetKey])

  return <div className="space-y-1" data-testid="human-verification">
    <div ref={container} />
    {error && <p className="text-xs text-rose-700" role="alert">{error}</p>}
  </div>
}
