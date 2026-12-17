import React from 'react'
export default function BrandMark({ inverse = false, className = '' }) {
  const ink = inverse ? '#fff' : '#080909'
  return <span className={`brand-mark ${className}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: ink }}>
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="12" height="12" rx="3" fill="none" stroke={ink} strokeWidth="1.8" /><rect x="9" y="2" width="12" height="12" rx="3" fill="none" stroke={ink} strokeWidth="1.8" /><path d="M18 17.2l.55 1.35L20 19.1l-1.45.55L18 21l-.55-1.35L16 19.1l1.45-.55L18 17.2z" fill={ink} /></svg>
    <span style={{ fontWeight: 800, letterSpacing: '-.04em' }}>管我一下</span>
  </span>
}
