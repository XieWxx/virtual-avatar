// 纯前端 Canvas 2D 分享海报引擎（零外部依赖）
// 逻辑画布 750 × 1000 px（3:4），默认 dpr = 2 导出 1500 × 2000 PNG；toBlob / 内存异常自动降级 dpr = 1。
import { resolveCharacterArt } from './characterArt'
import { getShortCode, getShortCommand } from './shortCode'

export const POSTER_LOGICAL_WIDTH = 750
export const POSTER_LOGICAL_HEIGHT = 1000
export const POSTER_WIDTH = POSTER_LOGICAL_WIDTH
export const POSTER_HEIGHT = POSTER_LOGICAL_HEIGHT

export const SENSITIVE_METRIC_KEYS = ['desire', 'hate', 'control']

export const POSTER_THEMES = {
  lavender: {
    id: 'lavender',
    label: '柔紫信笺',
    desc: '#f6f4fc → #e9e3fb',
    bgFrom: '#f6f4fc',
    bgTo: '#e9e3fb',
    ink: '#1b1630',
    sub: 'rgba(27,22,48,0.64)',
    faint: 'rgba(27,22,48,0.42)',
    accent: '#6a4bd0',
    accentInk: '#ffffff',
    accent2: '#b48cff',
    accentSoft: 'rgba(106,75,208,0.10)',
    card: 'rgba(255,255,255,0.88)',
    cardBorder: 'rgba(106,75,208,0.18)',
    groove: 'rgba(106,75,208,0.14)',
    tick: 'rgba(27,22,48,0.22)',
    watermark: 'rgba(27,22,48,0.38)',
  },
  midnight: {
    id: 'midnight',
    label: '夜幕鎏金',
    desc: '#120e24 → #211742',
    bgFrom: '#120e24',
    bgTo: '#211742',
    ink: '#f7f3ff',
    sub: 'rgba(247,243,255,0.70)',
    faint: 'rgba(247,243,255,0.46)',
    accent: '#e6be6a',
    accentInk: '#1b1430',
    accent2: '#b18cff',
    accentSoft: 'rgba(230,190,106,0.14)',
    card: 'rgba(255,255,255,0.065)',
    cardBorder: 'rgba(230,190,106,0.30)',
    groove: 'rgba(255,255,255,0.12)',
    tick: 'rgba(255,255,255,0.34)',
    watermark: 'rgba(247,243,255,0.42)',
  },
  obsidian: {
    id: 'obsidian',
    label: '典藏黑卡',
    desc: '#080909 → #14131a',
    bgFrom: '#080909',
    bgTo: '#14131a',
    ink: '#f5f5f7',
    sub: 'rgba(245,245,247,0.64)',
    faint: 'rgba(245,245,247,0.42)',
    accent: '#9b8cff',
    accentInk: '#12101c',
    accent2: '#6fd6ff',
    accentSoft: 'rgba(155,140,255,0.14)',
    card: 'rgba(255,255,255,0.055)',
    cardBorder: 'rgba(155,140,255,0.32)',
    groove: 'rgba(255,255,255,0.11)',
    tick: 'rgba(255,255,255,0.32)',
    watermark: 'rgba(245,245,247,0.38)',
  },
}

export const RARITY_STYLES = {
  SECRET: { label: '隐秘典藏', color: '#f4c66a', color2: '#b18cff', stars: 5 },
  ULTRA: { label: '至臻心动', color: '#e6be6a', color2: '#f6dfa8', stars: 4 },
  HOLO: { label: '全息幻彩', color: '#6fd6ff', color2: '#b18cff', stars: 3 },
  RARE: { label: '稀有定格', color: '#8b74e8', color2: '#c3b4ff', stars: 2 },
  COMMON: { label: '日常心动', color: '#9aa0b4', color2: '#c9cedd', stars: 1 },
}

const FONT_SANS = '"DM Sans", -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
const FONT_DISPLAY = 'Epilogue, "PingFang SC", "Microsoft YaHei", sans-serif'
const FONT_MONO = '"SFMono-Regular", Menlo, Consolas, monospace'
const FONT_SERIF = 'Georgia, "Songti SC", "SimSun", serif'

/* ---------------- 颜色与路径工具 ---------------- */

function hexToRgb(hex) {
  let h = String(hex || '').replace('#', '').trim()
  if (h.length === 3 || h.length === 4) {
    h = h
      .slice(0, 3)
      .split('')
      .map(c => c + c)
      .join('')
  }
  const n = parseInt(h.slice(0, 6), 16)
  if (!Number.isFinite(n)) return { r: 106, g: 75, b: 208 }
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

function rgba(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex)
  return `rgba(${r},${g},${b},${alpha})`
}

function parseGradientColors(grad) {
  const cols = String(grad || '').match(/#[0-9a-fA-F]{3,8}/g)
  if (cols && cols.length >= 2) return [cols[0], cols[1]]
  if (cols && cols.length === 1) return [cols[0], cols[0]]
  return ['#6a5cff', '#b06bff']
}

function clampVal(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(Number(r) || 0, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.arcTo(x + w, y, x + w, y + rr, rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr)
  ctx.lineTo(x + rr, y + h)
  ctx.arcTo(x, y + h, x, y + h - rr, rr)
  ctx.lineTo(x, y + rr)
  ctx.arcTo(x, y, x + rr, y, rr)
  ctx.closePath()
}

function fillRoundRect(ctx, x, y, w, h, r, fill, stroke = null, lineWidth = 1) {
  roundRectPath(ctx, x, y, w, h, r)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
}

function setFont(ctx, size, weight = '600', family = FONT_SANS, style = '') {
  ctx.font = `${style ? `${style} ` : ''}${weight} ${size}px ${family}`
}

function stripWrappingQuotes(text) {
  return String(text || '')
    .trim()
    .replace(/^[“"「『]+/, '')
    .replace(/[”"」』]+$/, '')
    .trim()
}

function truncateText(ctx, text, maxWidth) {
  const chars = Array.from(String(text ?? ''))
  const full = chars.join('')
  if (ctx.measureText(full).width <= maxWidth) return full
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > maxWidth) {
    chars.pop()
  }
  return `${chars.join('')}…`
}

function wrapText(ctx, text, maxWidth, maxLines = 4) {
  const chars = Array.from(String(text ?? '').replace(/\r/g, ''))
  const lines = []
  let line = ''
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]
    if (ch === '\n') {
      lines.push(line)
      line = ''
      continue
    }
    const test = line + ch
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line)
      line = ch
    } else {
      line = test
    }
  }
  if (line || lines.length === 0) lines.push(line)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    const lastChars = Array.from(kept[maxLines - 1] || '')
    while (lastChars.length > 0 && ctx.measureText(`${lastChars.join('')}…`).width > maxWidth) {
      lastChars.pop()
    }
    kept[maxLines - 1] = `${lastChars.join('')}…`
    return kept
  }
  return lines
}

/** 从 (x, y) 作为首行基线开始绘制多行文字，返回下一行基线 y。 */
function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, { maxLines = 4, align = 'left' } = {}) {
  const lines = wrapText(ctx, text, maxWidth, maxLines)
  lines.forEach((ln, idx) => {
    ctx.textAlign = align === 'center' ? 'center' : 'left'
    ctx.fillText(ln, align === 'center' ? x + maxWidth / 2 : x, y + idx * lineHeight)
  })
  ctx.textAlign = 'left'
  return y + lines.length * lineHeight
}

/* ---------------- 原生 Canvas 几何图标（不使用 SVG dataURL） ---------------- */

function drawStar(ctx, cx, cy, r, color) {
  ctx.save()
  ctx.beginPath()
  for (let i = 0; i < 10; i += 1) {
    const rad = i % 2 === 0 ? r : r * 0.44
    const ang = -Math.PI / 2 + (i * Math.PI) / 5
    const px = cx + Math.cos(ang) * rad
    const py = cy + Math.sin(ang) * rad
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function drawLock(ctx, cx, cy, size, color) {
  ctx.save()
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  const bw = size * 0.82
  const bh = size * 0.58
  const bodyY = cy - bh * 0.1
  roundRectPath(ctx, cx - bw / 2, bodyY, bw, bh, size * 0.14)
  ctx.fill()
  ctx.lineWidth = Math.max(1.6, size * 0.13)
  ctx.beginPath()
  ctx.arc(cx, bodyY, size * 0.27, Math.PI, 0)
  ctx.stroke()
  ctx.restore()
}

function drawHeart(ctx, cx, cy, size, color) {
  ctx.save()
  ctx.beginPath()
  const s = size
  ctx.moveTo(cx, cy + s * 0.4)
  ctx.bezierCurveTo(cx - s * 0.62, cy - s * 0.04, cx - s * 0.5, cy - s * 0.58, cx, cy - s * 0.22)
  ctx.bezierCurveTo(cx + s * 0.5, cy - s * 0.58, cx + s * 0.62, cy - s * 0.04, cx, cy + s * 0.4)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

function drawSparkle(ctx, cx, cy, r, color) {
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(cx, cy - r)
  ctx.quadraticCurveTo(cx + r * 0.18, cy - r * 0.18, cx + r, cy)
  ctx.quadraticCurveTo(cx + r * 0.18, cy + r * 0.18, cx, cy + r)
  ctx.quadraticCurveTo(cx - r * 0.18, cy + r * 0.18, cx - r, cy)
  ctx.quadraticCurveTo(cx - r * 0.18, cy - r * 0.18, cx, cy - r)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}

/* ---------------- 背景 / 立绘视窗 ---------------- */

function drawBackdrop(ctx, theme, rarity = null) {
  const g = ctx.createLinearGradient(0, 0, POSTER_WIDTH, POSTER_HEIGHT)
  g.addColorStop(0, theme.bgFrom)
  g.addColorStop(1, theme.bgTo)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT)

  const accent1 = rarity?.color || theme.accent
  const accent2 = rarity?.color2 || theme.accent2
  const blob = (cx, cy, r, color, alpha) => {
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    rg.addColorStop(0, rgba(color, alpha))
    rg.addColorStop(1, rgba(color, 0))
    ctx.fillStyle = rg
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
  }
  const strong = theme.id === 'lavender' ? 1 : 1.4
  blob(76, 46, 310, accent1, 0.15 * strong)
  blob(710, 980, 360, accent2, 0.16 * strong)
  blob(680, 110, 210, accent2, 0.09 * strong)

  ctx.save()
  if (theme.id !== 'lavender') {
    for (let i = 0; i < 30; i += 1) {
      const x = 46 + ((i * 137) % 660)
      const y = 50 + ((i * 211) % 900)
      ctx.beginPath()
      ctx.arc(x, y, i % 6 === 0 ? 1.7 : 1, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255,255,255,0.16)'
      ctx.fill()
    }
  } else {
    for (let i = 0; i < 22; i += 1) {
      const x = 50 + ((i * 149) % 650)
      const y = 60 + ((i * 197) % 880)
      ctx.beginPath()
      ctx.arc(x, y, i % 5 === 0 ? 1.6 : 1, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(106,75,208,0.10)'
      ctx.fill()
    }
  }
  ctx.restore()

  const vg = ctx.createLinearGradient(0, 680, 0, POSTER_HEIGHT)
  vg.addColorStop(0, 'rgba(0,0,0,0)')
  vg.addColorStop(1, theme.id === 'lavender' ? 'rgba(106,75,208,0.05)' : 'rgba(0,0,0,0.24)')
  ctx.fillStyle = vg
  ctx.fillRect(0, 680, POSTER_WIDTH, 320)
}

function drawArtwork(ctx, { x, y, w, h, shape = 'rounded', radius = 28, image, character, fit = 'contain' }) {
  ctx.save()
  if (shape === 'circle') {
    ctx.beginPath()
    ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2)
    ctx.clip()
  } else {
    roundRectPath(ctx, x, y, w, h, radius)
    ctx.clip()
  }

  const [c1, c2] = parseGradientColors(character?.grad)
  const grd = ctx.createLinearGradient(x, y, x + w, y + h)
  grd.addColorStop(0, c1)
  grd.addColorStop(1, c2)
  ctx.fillStyle = grd
  ctx.fillRect(x, y, w, h)

  // 顶部柔光
  const sheen = ctx.createRadialGradient(x + w * 0.3, y + h * 0.2, 0, x + w * 0.3, y + h * 0.2, Math.max(w, h) * 0.8)
  sheen.addColorStop(0, 'rgba(255,255,255,0.28)')
  sheen.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = sheen
  ctx.fillRect(x, y, w, h)

  if (image) {
    const iw = image.naturalWidth || image.width || 1
    const ih = image.naturalHeight || image.height || 1
    if (fit === 'cover') {
      const scale = Math.max(w / iw, h / ih)
      const dw = iw * scale
      const dh = ih * scale
      const dx = x + (w - dw) / 2
      const dy = y + (h - dh) / 2
      try {
        ctx.drawImage(image, dx, dy, dw, dh)
      } catch {
        // ignore draw failure
      }
    } else {
      const scale = Math.min(w / iw, h / ih) * 0.94
      const dw = iw * scale
      const dh = ih * scale
      const dx = x + (w - dw) / 2
      const dy = y + (h - dh) / 2
      try {
        ctx.drawImage(image, dx, dy, dw, dh)
      } catch {
        // ignore draw failure
      }
    }
  } else {
    const minSide = Math.min(w, h)
    const cx = x + w / 2
    const cy = y + h / 2
    ctx.save()
    ctx.globalAlpha = 0.24
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 2
    for (let i = 1; i <= 4; i += 1) {
      ctx.beginPath()
      ctx.arc(x + w * 0.76, y + h * 0.26, minSide * 0.1 * i, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.arc(x + w * 0.2, y + h * 0.86, minSide * 0.22, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    const initial = String(character?.name || '?').slice(0, 1)
    setFont(ctx, minSide * 0.46, '900', FONT_DISPLAY)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(255,255,255,0.92)'
    ctx.shadowColor = 'rgba(0,0,0,0.18)'
    ctx.shadowBlur = 18
    ctx.fillText(initial, cx, cy + 4)
    ctx.shadowBlur = 0
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    drawSparkle(ctx, x + w * 0.18, y + h * 0.24, minSide * 0.06, 'rgba(255,255,255,0.78)')
    drawSparkle(ctx, x + w * 0.86, y + h * 0.72, minSide * 0.045, 'rgba(255,255,255,0.62)')
  }

  ctx.restore()
}

function drawPillRow(ctx, items, { startX = 48, startY = 0, maxX = 702, gap = 10, height = 32, size = 13, theme, highlightFirst = true }) {
  let x = startX
  let y = startY
  const maxTextW = Math.max(80, maxX - startX - 32)
  items.forEach((item, idx) => {
    if (!item?.text) return
    setFont(ctx, size, '700')
    const safeText = truncateText(ctx, item.text, maxTextW)
    const tw = ctx.measureText(safeText).width
    const w = tw + 32
    if (x + w > maxX && x > startX) {
      x = startX
      y += height + 8
    }
    const highlight = highlightFirst && idx === 0
    fillRoundRect(ctx, x, y, w, height, height / 2, highlight ? theme.accent : theme.card, highlight ? null : theme.cardBorder, 1)
    ctx.fillStyle = highlight ? theme.accentInk : theme.ink
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(safeText, x + 16, y + height / 2 + 0.5)
    x += w + gap
  })
  ctx.textBaseline = 'alphabetic'
  return y + height
}

/* ---------------- 图片安全加载 ---------------- */

function loadImageSafely(src, { skipCover = false, timeout = 3000 } = {}) {
  return new Promise(resolve => {
    if (!src || skipCover || typeof Image === 'undefined') {
      resolve(null)
      return
    }
    const s = String(src)
    const isData = /^(data:|blob:)/i.test(s)
    const isRootRelative = s.startsWith('/') && !s.startsWith('//')
    const img = new Image()
    let settled = false
    const finish = val => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(val)
    }
    const timer = setTimeout(() => finish(null), timeout)
    if (!isData && !isRootRelative) {
      try {
        img.crossOrigin = 'anonymous'
      } catch {
        // ignore
      }
    }
    img.onload = () => finish((img.naturalWidth || img.width || 0) > 0 ? img : null)
    img.onerror = () => finish(null)
    try {
      img.src = s
    } catch {
      finish(null)
    }
  })
}

/* ---------------- 模板 A：User × Persona 专属羁绊关系海报 ---------------- */

function drawBondPoster(ctx, data) {
  const {
    theme,
    character = {},
    bond = {},
    schema = [],
    activeValues = {},
    chemistry = null,
    activeMemberName = '',
    options: opt = {},
    coverImage = null,
    fitMode = 'contain',
    memories = [],
    shortCode = '',
    shortCommand = '',
  } = data

  const hideSensitive = opt.hideSensitive !== false
  const hideValues = Boolean(opt.hideValues)
  const includeShortCode = opt.includeShortCode !== false

  drawBackdrop(ctx, theme)

  // 顶部品牌行
  setFont(ctx, 23, '900', FONT_DISPLAY)
  ctx.fillStyle = theme.ink
  ctx.textAlign = 'left'
  ctx.fillText('管我一下', 48, 60)
  const brandW = ctx.measureText('管我一下').width
  setFont(ctx, 12, '700')
  ctx.fillStyle = theme.accent
  ctx.fillText('· USER × PERSONA', 48 + brandW + 10, 59)

  setFont(ctx, 13, '700')
  const headPillText = '专属羁绊档案'
  const headPillW = ctx.measureText(headPillText).width + 44
  fillRoundRect(ctx, 702 - headPillW, 36, headPillW, 32, 16, theme.accentSoft, rgba(theme.accent, 0.26), 1)
  drawLock(ctx, 702 - headPillW + 20, 52, 14, theme.accent)
  ctx.fillStyle = theme.accent
  ctx.textBaseline = 'middle'
  ctx.fillText(headPillText, 702 - headPillW + 34, 53)
  ctx.textBaseline = 'alphabetic'

  // 立绘视窗
  const artX = 48
  const artY = 86
  const artW = 654
  const artH = 256
  ctx.save()
  ctx.shadowColor = theme.id === 'lavender' ? 'rgba(54,36,120,0.16)' : 'rgba(0,0,0,0.42)'
  ctx.shadowBlur = 30
  ctx.shadowOffsetY = 14
  fillRoundRect(ctx, artX, artY, artW, artH, 30, theme.card)
  ctx.restore()

  drawArtwork(ctx, {
    x: artX,
    y: artY,
    w: artW,
    h: artH,
    shape: 'rounded',
    radius: 30,
    image: coverImage,
    character,
    fit: fitMode,
  })

  ctx.save()
  roundRectPath(ctx, artX, artY, artW, artH, 30)
  ctx.clip()
  const artOverlay = ctx.createLinearGradient(0, artY + artH * 0.4, 0, artY + artH)
  artOverlay.addColorStop(0, 'rgba(8,9,18,0)')
  artOverlay.addColorStop(1, 'rgba(8,9,18,0.74)')
  ctx.fillStyle = artOverlay
  ctx.fillRect(artX, artY, artW, artH)

  const uid = String(bond?.userId || 'u_9f2a8c')
    .replace(/^u_/i, '')
    .toUpperCase()
  setFont(ctx, 12, '700', FONT_MONO)
  const noText = `NO.${uid}`
  const noW = ctx.measureText(noText).width + 26
  fillRoundRect(ctx, artX + 20, artY + 16, noW, 26, 13, 'rgba(8,9,18,0.44)', 'rgba(255,255,255,0.24)', 1)
  ctx.fillStyle = 'rgba(255,255,255,0.92)'
  ctx.textBaseline = 'middle'
  ctx.fillText(noText, artX + 20 + 13, artY + 16 + 14)
  ctx.textBaseline = 'alphabetic'

  const charName = truncateText(ctx, character.name || '专属角色', 580)
  setFont(ctx, 36, '900', FONT_DISPLAY)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(charName, artX + 26, artY + artH - 34)
  const nameW = ctx.measureText(charName).width
  const subLine = activeMemberName
    ? `群像视角 · ${activeMemberName}`
    : character.callShort
    ? `喊你「${character.callShort}」`
    : character.typeLabel || ''
  if (subLine && nameW < 250) {
    setFont(ctx, 14, '600')
    ctx.fillStyle = 'rgba(255,255,255,0.84)'
    ctx.fillText(truncateText(ctx, subLine, 654 - 52 - nameW - 14), artX + 26 + nameW + 14, artY + artH - 36)
  }
  ctx.restore()

  // 化学反应称号 + 解读
  const chemTitle = chemistry?.title || '专属关系演进中'
  const chemTone = chemistry?.tone || '每一次真实互动，都在悄悄改变这段只属于你们的关系。'
  setFont(ctx, 31, '900', FONT_DISPLAY)
  ctx.fillStyle = theme.ink
  ctx.textAlign = 'left'
  ctx.fillText(truncateText(ctx, chemTitle, 540), 50, 386)
  drawHeart(ctx, 676, 374, 26, rgba(theme.accent, 0.75))
  drawSparkle(ctx, 654, 360, 8, rgba(theme.accent, 0.5))

  setFont(ctx, 15, '500')
  ctx.fillStyle = theme.sub
  const toneStart = 412
  const toneLineH = 23
  const toneEnd = drawWrappedText(ctx, chemTone, 50, toneStart, 648, toneLineH, { maxLines: 2 })
  const toneLines = Math.round((toneEnd - toneStart) / toneLineH)

  // 状态胶囊
  const memberObj = Array.isArray(character.groupCast)
    ? character.groupCast.find(m => m.name === activeMemberName)
    : null
  const callYouText = memberObj?.callYou || character.callShort || ''
  const pillItems = [
    { text: `当前情绪：${bond?.moodTag || '已对齐开场状态'}` },
    { text: `第 ${(bond?.resetCount || 0) + 1} 周目 · 已演化 ${bond?.turnCount || 0} 轮` },
  ]
  if (callYouText) pillItems.push({ text: `喊你「${callYouText}」` })
  const pillsStartY = toneStart + toneLines * toneLineH + 2
  const pillsBottom = drawPillRow(ctx, pillItems, {
    startX: 48,
    startY: pillsStartY,
    maxX: 702,
    gap: 9,
    height: 32,
    size: 13,
    theme,
  })

  // 精选属性条（最多 6 项）
  const sensitiveSet = new Set(SENSITIVE_METRIC_KEYS)
  let metricList = Array.isArray(schema) ? schema.slice() : []
  if (Array.isArray(opt.selectedMetricKeys)) {
    const sel = new Set(opt.selectedMetricKeys)
    metricList = metricList.filter(m => sel.has(m.key))
  }
  if (hideSensitive) metricList = metricList.filter(m => !sensitiveSet.has(m.key))
  metricList = metricList.slice(0, 6)

  const metricsHeaderY = pillsBottom + 24
  setFont(ctx, 13, '700')
  ctx.fillStyle = theme.accent
  ctx.textAlign = 'left'
  ctx.fillText('专属维度片段', 52, metricsHeaderY)
  setFont(ctx, 12, '500')
  ctx.fillStyle = theme.faint
  ctx.textAlign = 'right'
  ctx.fillText(hideValues ? '仅晒定性倾向 · 隐藏精确数值' : '实时数值快照', 698, metricsHeaderY)
  ctx.textAlign = 'left'

  const rowsTop = metricsHeaderY + 20
  const rowsBottomLimit = 794
  const availRowsH = Math.max(0, rowsBottomLimit - rowsTop)
  const maxFitRows = Math.max(1, Math.floor(availRowsH / 22))
  const visibleMetrics = metricList.slice(0, maxFitRows)
  if (visibleMetrics.length === 0) {
    fillRoundRect(ctx, 48, rowsTop, 654, Math.min(70, availRowsH), 20, theme.card, theme.cardBorder, 1)
    setFont(ctx, 15, '600')
    ctx.fillStyle = theme.sub
    ctx.textAlign = 'center'
    ctx.fillText('本次未选择展示维度，留一份只属于你们的空白。', 375, rowsTop + Math.min(42, availRowsH * 0.6))
    ctx.textAlign = 'left'
  } else {
    const rowH = Math.max(22, Math.min(34, Math.floor(availRowsH / visibleMetrics.length)))
    visibleMetrics.forEach((m, idx) => {
      const val = clampVal(activeValues?.[m.key] ?? m.initialValue ?? 50)
      const cy = rowsTop + idx * rowH + rowH / 2
      const labelX = 56
      const barX = 236
      const barW = 320
      const valRight = 698
      const barH = 10

      setFont(ctx, 16, '700')
      ctx.fillStyle = theme.ink
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.fillText(truncateText(ctx, m.label || m.key, 168), labelX, cy + 0.5)

      fillRoundRect(ctx, barX, cy - barH / 2, barW, barH, barH / 2, theme.groove)
      const fillW = (barW * val) / 100
      if (fillW > 0) {
        ctx.save()
        roundRectPath(ctx, barX, cy - barH / 2, barW, barH, barH / 2)
        ctx.clip()
        ctx.fillStyle = m.barColor || theme.accent
        ctx.fillRect(barX, cy - barH / 2, Math.max(5, fillW), barH)
        ctx.restore()
      }
      ;[0.2, 0.4, 0.6, 0.8].forEach(p => {
        const tx = barX + barW * p
        ctx.beginPath()
        ctx.moveTo(tx, cy - barH / 2 - 2)
        ctx.lineTo(tx, cy + barH / 2 + 2)
        ctx.lineWidth = 1
        ctx.strokeStyle = theme.tick
        ctx.stroke()
      })
      if (val >= 70) {
        ctx.save()
        ctx.beginPath()
        ctx.arc(barX + barW, cy, 4.5, 0, Math.PI * 2)
        ctx.fillStyle = theme.accent
        ctx.shadowColor = theme.accent
        ctx.shadowBlur = 10
        ctx.fill()
        ctx.restore()
      }

      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      if (hideValues) {
        setFont(ctx, 13, '700')
        ctx.fillStyle = theme.accent
        ctx.fillText(val >= 70 ? '偏高 · 升温' : val < 35 ? '偏低 · 克制' : '平稳 · 演进中', valRight, cy + 0.5)
      } else {
        setFont(ctx, 12, '600')
        ctx.fillStyle = theme.faint
        ctx.fillText('/100', valRight, cy + 2)
        const suffixW = ctx.measureText('/100').width
        setFont(ctx, 19, '800', FONT_MONO)
        ctx.fillStyle = theme.ink
        ctx.fillText(String(val), valRight - suffixW - 2, cy + 0.5)
      }
    })
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
  }

  // 最近演化片段 / 私人记忆摘录
  const logs = Array.isArray(bond?.eventLogs) ? bond.eventLogs : []
  const latestLog = logs[0]
  let snippetLabel = '最近的静默演化片段'
  let snippetText = ''
  if (latestLog?.note) {
    snippetText = `${latestLog.memberName ? `[${latestLog.memberName}] ` : ''}${latestLog.note}`
  } else if (Array.isArray(memories) && memories[0]?.content) {
    snippetLabel = '私人记忆本摘录'
    snippetText = memories[0].content
  } else {
    snippetText = '外部 MCP 尚未留下演化记录 · 这段关系仍保持作者设定的初始档案。'
  }
  fillRoundRect(ctx, 48, 806, 654, 82, 20, theme.card, theme.cardBorder, 1)
  fillRoundRect(ctx, 62, 824, 4, 46, 2, theme.accent)
  setFont(ctx, 12, '700')
  ctx.fillStyle = theme.accent
  ctx.fillText(snippetLabel, 78, 828)
  setFont(ctx, 14, '500')
  ctx.fillStyle = theme.sub
  drawWrappedText(ctx, snippetText, 78, 851, 600, 21, { maxLines: 2 })

  // 底部短码与水印
  ctx.beginPath()
  ctx.moveTo(48, 912)
  ctx.lineTo(702, 912)
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1
  ctx.stroke()

  if (includeShortCode && shortCode) {
    const footerText = shortCommand || `管我一下 ${shortCode}`
    setFont(ctx, 14, '700')
    const fw = Math.min(460, ctx.measureText(footerText).width + 54)
    fillRoundRect(ctx, 48, 924, fw, 34, 17, theme.accentSoft, rgba(theme.accent, 0.28), 1)
    drawHeart(ctx, 68, 941, 13, theme.accent)
    ctx.fillStyle = theme.accent
    ctx.textBaseline = 'middle'
    ctx.fillText(truncateText(ctx, footerText, fw - 48), 84, 942)
    ctx.textBaseline = 'alphabetic'
  } else {
    setFont(ctx, 13, '600')
    ctx.fillStyle = theme.sub
    ctx.fillText('专属档案 · 仅本人可见', 50, 945)
  }
  setFont(ctx, 12, '500')
  ctx.fillStyle = theme.watermark
  ctx.textAlign = 'right'
  ctx.fillText('管我一下 · 本地绘制', 702, 945)
  ctx.textAlign = 'left'
}

/* ---------------- 模板 B：心动成就定格海报 ---------------- */

function drawAchievementPoster(ctx, data) {
  const { theme, character = {}, achievement = {}, options: opt = {}, coverImage = null, fitMode = 'contain', shortCode = '', shortCommand = '' } = data
  const hideClient = Boolean(opt.hideClient)
  const showMonologue = opt.showMonologue !== false
  const includeShortCode = opt.includeShortCode !== false
  const rarityKey = String(achievement?.rarity || 'COMMON').toUpperCase()
  const rarity = RARITY_STYLES[rarityKey] || RARITY_STYLES.COMMON

  drawBackdrop(ctx, theme, rarity)

  // 稀有度边框光环
  ctx.save()
  ctx.shadowColor = rgba(rarity.color, 0.45)
  ctx.shadowBlur = 24
  fillRoundRect(ctx, 24, 24, 702, 952, 34, null, rgba(rarity.color, 0.55), 2)
  ctx.restore()
  fillRoundRect(ctx, 34, 34, 682, 932, 28, null, rgba(rarity.color, 0.22), 1)

  // 顶部题签
  setFont(ctx, 12, '700')
  ctx.fillStyle = rarity.color
  ctx.textAlign = 'center'
  ctx.fillText('心动定格 · MOMENT ARCHIVE', 375, 62)

  // 稀有度星标
  const stars = rarity.stars
  const starGap = 30
  const starStartX = 375 - ((stars - 1) * starGap) / 2
  for (let i = 0; i < stars; i += 1) {
    drawStar(ctx, starStartX + i * starGap, 86, 10 + (stars >= 4 ? 1 : 0), rarity.color)
  }

  // 稀有度文本徽标（色觉无障碍补充）
  const rarityText = `${rarityKey} · ${rarity.label}`
  setFont(ctx, 11, '800')
  const rtw = ctx.measureText(rarityText).width + 26
  fillRoundRect(ctx, 375 - rtw / 2, 102, rtw, 24, 12, theme.card, rgba(rarity.color, 0.45), 1)
  ctx.fillStyle = rarity.color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(rarityText, 375, 114.5)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'

  // 光环头图
  const halo = ctx.createRadialGradient(375, 212, 18, 375, 212, 152)
  halo.addColorStop(0, rgba(rarity.color, 0.34))
  halo.addColorStop(0.52, rgba(rarity.color2, 0.16))
  halo.addColorStop(1, rgba(rarity.color2, 0))
  ctx.fillStyle = halo
  ctx.fillRect(190, 58, 370, 310)

  ;[112, 96, 82].forEach((r, i) => {
    ctx.beginPath()
    ctx.arc(375, 212, r, 0, Math.PI * 2)
    ctx.strokeStyle = rgba(rarity.color, [0.14, 0.26, 0.44][i])
    ctx.lineWidth = i === 2 ? 2.5 : 1.2
    ctx.stroke()
  })

  // 立绘圆章
  const cx = 375
  const cy = 212
  const rad = 68
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, rad + 6, 0, Math.PI * 2)
  ctx.fillStyle = theme.id === 'lavender' ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.09)'
  ctx.fill()
  ctx.restore()
  drawArtwork(ctx, {
    x: cx - rad,
    y: cy - rad,
    w: rad * 2,
    h: rad * 2,
    shape: 'circle',
    image: coverImage,
    character,
    fit: fitMode,
  })
  ctx.beginPath()
  ctx.arc(cx, cy, rad + 2, 0, Math.PI * 2)
  ctx.strokeStyle = rarity.color
  ctx.lineWidth = 4
  ctx.stroke()

  drawSparkle(ctx, cx - 110, cy - 60, 9, rgba(rarity.color, 0.82))
  drawSparkle(ctx, cx + 112, cy - 36, 7, rgba(rarity.color2, 0.82))
  drawSparkle(ctx, cx + 90, cy + 68, 6, rgba(rarity.color, 0.62))

  // 角色名胶囊（含共创角标）
  const charName = character.name || achievement.charName || '未知角色'
  const isCustom = Boolean(character.isUserPublished || achievement.isCustomChar)
  const rawNameLabel = isCustom ? `${charName} · 共创` : charName
  setFont(ctx, 15, '700')
  const nameLabel = truncateText(ctx, rawNameLabel, 560)
  const npw = ctx.measureText(nameLabel).width + 42
  fillRoundRect(ctx, 375 - npw / 2, 292, npw, 32, 16, theme.card, rgba(rarity.color, 0.36), 1)
  ctx.fillStyle = theme.ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(nameLabel, 375, 309)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'

  // 成就标题（居中，最多 2 行）
  setFont(ctx, 34, '900', FONT_DISPLAY)
  const titleLines = wrapText(ctx, achievement.title || '未命名的心动瞬间', 586, 2)
  const titleLineH = 44
  const titleBlockH = titleLines.length * titleLineH
  const titleBlockTop = 342 + (94 - titleBlockH) / 2
  ctx.fillStyle = theme.ink
  ctx.textAlign = 'center'
  titleLines.forEach((ln, i) => {
    ctx.fillText(ln, 375, titleBlockTop + 34 + i * titleLineH)
  })

  // 解锁时间与来源客户端
  setFont(ctx, 15, '600')
  ctx.fillStyle = theme.sub
  const metaParts = []
  if (achievement.unlockedAt) metaParts.push(`定格于 ${achievement.unlockedAt}`)
  if (!hideClient && achievement.client) metaParts.push(`来源 ${achievement.client}`)
  ctx.fillText(truncateText(ctx, metaParts.join('  ·  ') || '心动已被悄悄定格', 600), 375, 460)
  ctx.textAlign = 'left'

  // 触发当场原话引文卡
  const cardX = 56
  const cardY = 480
  const cardW = 638
  const cardH = 162
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 26, theme.card, theme.cardBorder, 1.5)
  fillRoundRect(ctx, cardX + 20, cardY + 22, 4, 36, 2, rarity.color)
  setFont(ctx, 12, '700')
  ctx.fillStyle = rarity.color
  ctx.fillText('触发当场原话', cardX + 36, cardY + 40)

  setFont(ctx, 76, '900', FONT_SERIF)
  ctx.fillStyle = rgba(rarity.color, 0.2)
  ctx.textAlign = 'right'
  ctx.fillText('“', cardX + cardW - 18, cardY + 86)
  ctx.textAlign = 'left'

  const quoteRaw = stripWrappingQuotes(achievement.quote) || '这一瞬，被悄悄定格进了只属于你们的档案。'
  const quoteText = `“${quoteRaw}”`
  setFont(ctx, 21, '700')
  let quoteLines = wrapText(ctx, quoteText, cardW - 72, 3)
  let quoteSize = 21
  if (quoteText.length > 58) {
    quoteSize = 18
    setFont(ctx, quoteSize, '700')
    quoteLines = wrapText(ctx, quoteText, cardW - 72, 3)
  }
  const qLineH = quoteLines.length >= 3 ? 27 : 31
  const qAvailTop = cardY + 62
  const qAvailH = cardH - 62 - 16
  const qBlockH = quoteLines.length * qLineH
  const qFirstBaseline = qAvailTop + Math.max(0, (qAvailH - qBlockH) / 2) + qLineH * 0.72
  ctx.fillStyle = theme.ink
  quoteLines.forEach((ln, i) => {
    ctx.fillText(ln, cardX + 36, qFirstBaseline + i * qLineH)
  })

  // 角色内心独白私密便签
  const monoText = String(achievement.monologue || '')
    .replace(/^内心独白[:：]\s*/, '')
    .trim()
  const hasMono = showMonologue && Boolean(monoText)
  let nextY = cardY + cardH + 18
  if (hasMono) {
    const mx = 74
    const my = nextY
    const mw = 602
    const mh = 88
    fillRoundRect(ctx, mx, my, mw, mh, 20, theme.accentSoft, rgba(theme.accent, 0.24), 1)
    drawHeart(ctx, mx + 26, my + 26, 13, theme.accent)
    setFont(ctx, 12, '700')
    ctx.fillStyle = theme.accent
    ctx.fillText('角色内心独白 · 私密便签', mx + 42, my + 30)
    setFont(ctx, 16, '500')
    ctx.fillStyle = theme.ink
    drawWrappedText(ctx, monoText, mx + 24, my + 55, mw - 48, 22, { maxLines: 2 })
    nextY = my + mh + 16
  }

  // 解锁条件回顾
  const condText = achievement.condition || '在真实对话中，由外部 Agent 自主调用 unlock_achievement 定格这一瞬。'
  setFont(ctx, 15, '500')
  const condLines = wrapText(ctx, condText, 590, 2)
  const condH = Math.max(74, 48 + condLines.length * 22)
  const condY = hasMono ? nextY : cardY + cardH + 18
  fillRoundRect(ctx, 56, condY, 638, condH, 22, theme.card, theme.cardBorder, 1)
  setFont(ctx, 12, '700')
  ctx.fillStyle = theme.accent
  ctx.fillText('解锁线索回顾', 78, condY + 27)
  setFont(ctx, 15, '500')
  ctx.fillStyle = theme.sub
  condLines.forEach((ln, i) => {
    ctx.fillText(ln, 78, condY + 51 + i * 22)
  })

  // 底部短码与水印
  ctx.beginPath()
  ctx.moveTo(48, 912)
  ctx.lineTo(702, 912)
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1
  ctx.stroke()

  if (includeShortCode && shortCode) {
    const footerText = shortCommand || `管我一下 ${shortCode}`
    setFont(ctx, 14, '700')
    const fw = Math.min(460, ctx.measureText(footerText).width + 54)
    fillRoundRect(ctx, 48, 924, fw, 34, 17, theme.accentSoft, rgba(theme.accent, 0.28), 1)
    drawStar(ctx, 68, 941, 8, theme.accent)
    ctx.fillStyle = theme.accent
    ctx.textBaseline = 'middle'
    ctx.fillText(truncateText(ctx, footerText, fw - 48), 84, 942)
    ctx.textBaseline = 'alphabetic'
  } else {
    setFont(ctx, 13, '600')
    ctx.fillStyle = theme.sub
    ctx.fillText('典藏定格 · 仅本人可见', 50, 945)
  }
  setFont(ctx, 12, '500')
  ctx.fillStyle = theme.watermark
  ctx.textAlign = 'right'
  ctx.fillText('管我一下 · 本地绘制', 702, 945)
  ctx.textAlign = 'left'
}

/* ---------------- 对外 API ---------------- */

/**
 * 构建海报画布（不负责导出）。
 * options: {
 *   template: 'bond' | 'achievement',
 *   theme: 'lavender' | 'midnight' | 'obsidian',
 *   character, bond, schema, activeValues, chemistry, activeMemberName, achievement,
 *   memories: Array<{content}>,
 *   shortCode, shortCommand,
 *   options: { hideSensitive, selectedMetricKeys, hideValues, includeShortCode, showMonologue, hideClient },
 *   dpr = 2, skipCover = false
 * }
 */
export async function buildPosterCanvas(options = {}) {
  if (typeof document === 'undefined') throw new Error('当前环境不支持 Canvas 绘制')
  const {
    template = 'bond',
    theme: themeId = 'lavender',
    character = {},
    bond = {},
    schema = [],
    activeValues = {},
    chemistry = null,
    activeMemberName = '',
    achievement = null,
    memories = [],
    options: opt = {},
    dpr: inputDpr = 2,
    skipCover = false,
  } = options

  const dpr = Math.max(1, Math.min(3, Number(inputDpr) || 2))
  const theme = POSTER_THEMES[themeId] || POSTER_THEMES.lavender

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(POSTER_LOGICAL_WIDTH * dpr)
  canvas.height = Math.round(POSTER_LOGICAL_HEIGHT * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D')
  ctx.scale(dpr, dpr)

  const targetChar = template === 'achievement' ? character || {} : character || {}
  const artSrc = resolveCharacterArt(targetChar)
  const coverImage = await loadImageSafely(artSrc, { skipCover, timeout: 3000 })
  const fitMode = targetChar?.isCustomCover || /^(data:|blob:)/i.test(artSrc) ? 'cover' : 'contain'

  const shortCode = options.shortCode ?? (targetChar?.id ? getShortCode(targetChar) : '')
  const shortCommand = options.shortCommand ?? (targetChar?.id ? getShortCommand(targetChar) : '')

  const common = {
    theme,
    character: targetChar,
    options: opt,
    coverImage,
    fitMode,
    shortCode,
    shortCommand,
  }

  if (template === 'achievement') {
    drawAchievementPoster(ctx, { ...common, achievement: achievement || {} })
  } else {
    drawBondPoster(ctx, {
      ...common,
      bond,
      schema,
      activeValues,
      chemistry,
      activeMemberName,
      memories,
    })
  }

  return canvas
}

function canvasToPngBlob(canvas) {
  return new Promise(resolve => {
    try {
      canvas.toBlob(blob => resolve({ blob: blob || null, error: null }), 'image/png')
    } catch (error) {
      resolve({ blob: null, error })
    }
  })
}

function isSecurityError(err) {
  if (!err) return false
  const name = String(err.name || '')
  const msg = String(err.message || err)
  return name === 'SecurityError' || /tainted|cross-origin|insecure|unsafe/i.test(msg)
}

/**
 * 导出 DataURL（用于 <img> 预览，原生支持移动端长按保存）。
 * toDataURL 抛 SecurityError 时自动 skipCover 重绘渐变兜底；内存异常降级 dpr = 1。
 */
export async function renderPosterDataUrl(options = {}) {
  let dpr = Number(options.dpr) || 2
  let skipCover = Boolean(options.skipCover)
  let lastError = null

  for (let attempt = 0; attempt < 6; attempt += 1) {
    let canvas
    try {
      canvas = await buildPosterCanvas({ ...options, dpr, skipCover })
    } catch (err) {
      lastError = err
      if (dpr > 1) {
        dpr = 1
        continue
      }
      if (!skipCover) {
        skipCover = true
        continue
      }
      throw err
    }
    try {
      const dataUrl = canvas.toDataURL('image/png')
      if (!dataUrl || !dataUrl.startsWith('data:image')) throw new Error('导出画布失败')
      return { dataUrl, width: canvas.width, height: canvas.height, dpr, skipCover }
    } catch (err) {
      lastError = err
      if (isSecurityError(err) && !skipCover) {
        skipCover = true
        continue
      }
      if (dpr > 1) {
        dpr = 1
        continue
      }
      if (!skipCover) {
        skipCover = true
        continue
      }
      throw err
    }
  }
  throw lastError || new Error('海报导出失败')
}

/**
 * 下载用导出：优先 toBlob -> ObjectURL；SecurityError 时保持 dpr=2 先尝试 skipCover 重绘渐变兜底；
 * 仅非安全类内存异常降级 dpr = 1，并安全回退 dataURL（校验 data:image 前缀）。
 */
export async function generatePosterPng(options = {}) {
  let dpr = Number(options.dpr) || 2
  let skipCover = Boolean(options.skipCover)
  let lastError = null

  for (let attempt = 0; attempt < 6; attempt += 1) {
    let canvas
    try {
      canvas = await buildPosterCanvas({ ...options, dpr, skipCover })
    } catch (err) {
      lastError = err
      if (dpr > 1) {
        dpr = 1
        continue
      }
      if (!skipCover) {
        skipCover = true
        continue
      }
      throw err
    }

    const { blob, error: blobErr } = await canvasToPngBlob(canvas)
    if (blobErr) {
      lastError = blobErr
      if (isSecurityError(blobErr) && !skipCover) {
        skipCover = true
        continue
      }
    }

    let dataUrl = ''
    let urlErr = null
    try {
      const rawUrl = canvas.toDataURL('image/png')
      if (rawUrl && rawUrl.startsWith('data:image')) {
        dataUrl = rawUrl
      }
    } catch (err) {
      urlErr = err
      lastError = err
    }

    if (urlErr && isSecurityError(urlErr) && !skipCover) {
      skipCover = true
      continue
    }

    if (blob || dataUrl) {
      return { blob, dataUrl, width: canvas.width, height: canvas.height, dpr, skipCover }
    }

    if (dpr > 1) {
      dpr = 1
      continue
    }
    if (!skipCover) {
      skipCover = true
      continue
    }
  }

  throw lastError || new Error('图片导出失败')
}

/** 生成分享配图文案（弹窗「复制配图文案」与成就详情页「复制心动定格文案」共用）。 */
export function buildPosterCaption(options = {}) {
  const {
    template = 'bond',
    character = {},
    bond = {},
    chemistry = null,
    activeMemberName = '',
    achievement = null,
    options: opt = {},
  } = options
  const includeShortCode = opt.includeShortCode !== false
  const hideClient = Boolean(opt.hideClient)
  const showMonologue = opt.showMonologue !== false
  const shortCode = options.shortCode ?? (character?.id ? getShortCode(character) : '')

  if (template === 'achievement' && achievement) {
    const rarityLabel = (RARITY_STYLES[String(achievement.rarity || '').toUpperCase()] || RARITY_STYLES.COMMON).label
    const quote = stripWrappingQuotes(achievement.quote)
    const mono = String(achievement.monologue || '')
      .replace(/^内心独白[:：]\s*/, '')
      .trim()
    const meta = [
      achievement.unlockedAt ? `定格于 ${achievement.unlockedAt}` : '',
      !hideClient && achievement.client ? `来源 ${achievement.client}` : '',
    ]
      .filter(Boolean)
      .join(' · ')
    return [
      `✨ 心动定格 · 「${achievement.title || '未命名的心动瞬间'}」`,
      `来自 ${character?.name || achievement.charName || '专属角色'}${achievement.isCustomChar || character?.isUserPublished ? '（共创角色）' : ''} · ${rarityLabel}`,
      meta,
      quote ? `“${quote}”` : '',
      showMonologue && mono ? `💌 ${mono}` : '',
      achievement.condition ? `解锁线索：${achievement.condition}` : '',
      includeShortCode && shortCode ? `管我一下 ${shortCode}` : '',
      '#管我一下 #心动定格',
    ]
      .filter(Boolean)
      .join('\n')
  }

  const memberObj = Array.isArray(character?.groupCast)
    ? character.groupCast.find(m => m.name === activeMemberName)
    : null
  const callYou = memberObj?.callYou || character?.callShort || ''
  return [
    `💜 我的专属羁绊档案 · USER × ${character?.name || '专属角色'}`,
    chemistry?.title ? `当前化学反应：${chemistry.title}（${chemistry.tone}）` : '',
    activeMemberName ? `本次视角：${activeMemberName}` : '',
    bond?.moodTag ? `当前情绪：${bond.moodTag}` : '',
    `第 ${(bond?.resetCount || 0) + 1} 周目 · 已演化 ${bond?.turnCount || 0} 轮`,
    callYou ? `喊你「${callYou}」` : '',
    includeShortCode && shortCode ? `唤醒短码：管我一下 ${shortCode}` : '',
    '#管我一下 #专属羁绊档案',
  ]
    .filter(Boolean)
    .join('\n')
}
