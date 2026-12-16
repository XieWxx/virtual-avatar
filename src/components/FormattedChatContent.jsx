import React from 'react'
import AppIcon from '../icons/AppIcon'

/**
 * 将角色回复按【环境】/（动作）/ 真实说话 拆分成结构化段落，
 * 让用户在聊天框和开场白预览里一眼分清场景、动作与说出口的原话。
 */
export function parseMessageSegments(text) {
  const raw = String(text || '').trim()
  if (!raw) return []

  // 匹配 [环境：...] / 【环境：...】 以及 （动作...） / (...)
  const tokenRegex = /(\[(?:环境|场景)[：:][^\]]+\]|【(?:环境|场景)[：:][^】]+】|（[^）]+）|\([^)]+\))/g
  const segments = []
  let lastIdx = 0

  for (const match of raw.matchAll(tokenRegex)) {
    const idx = match.index ?? 0
    if (idx > lastIdx) {
      const spoken = raw.slice(lastIdx, idx).trim()
      if (spoken) segments.push({ type: 'speech', text: spoken })
    }
    const token = match[0]
    if (token.startsWith('[') || token.startsWith('【')) {
      const inner = token.slice(1, -1).replace(/^(?:环境|场景)[：:]/, '').trim()
      if (inner) segments.push({ type: 'env', text: inner })
    } else {
      const inner = token.slice(1, -1).trim()
      if (inner) segments.push({ type: 'action', text: inner })
    }
    lastIdx = idx + token.length
  }

  if (lastIdx < raw.length) {
    const tail = raw.slice(lastIdx).trim()
    if (tail) segments.push({ type: 'speech', text: tail })
  }

  return segments.length > 0 ? segments : [{ type: 'speech', text: raw }]
}

export default function FormattedChatContent({ text, compact = false }) {
  const segments = React.useMemo(() => parseMessageSegments(text), [text])

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {segments.map((seg, i) => {
        if (seg.type === 'env') {
          return (
            <div
              key={i}
              className="rounded-xl px-2.5 py-1.5 text-[11px] leading-snug flex items-start gap-1.5"
              style={{ background: '#ece8fa', color: '#5747a8' }}
            >
              <AppIcon name="compass" size={12} className="shrink-0 mt-0.5" />
              <span>
                <span className="font-bold mr-1">环境</span>
                {seg.text}
              </span>
            </div>
          )
        }
        if (seg.type === 'action') {
          return (
            <div
              key={i}
              className="rounded-xl px-2.5 py-1.5 text-xs leading-relaxed flex items-start gap-1.5"
              style={{ background: 'rgba(8,9,9,.045)', color: 'rgba(8,9,9,.62)' }}
            >
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white text-obsidian/55 shrink-0">
                动作
              </span>
              <span>{seg.text}</span>
            </div>
          )
        }
        return (
          <div key={i} className="text-sm leading-relaxed font-medium text-obsidian">
            {seg.text}
          </div>
        )
      })}
    </div>
  )
}
