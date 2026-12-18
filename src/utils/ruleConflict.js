export const DEFAULT_GENERATION_HINTS = { temperature: 0.75, replyLength: '中等（120~240字）', burstMode: '自然单条或双条', topP: 0.9, notes: '' }
const textOf = value => typeof value === 'string' ? value : JSON.stringify(value || '')
const asArray = value => Array.isArray(value) ? value : []
const rulesOf = book => Array.isArray(book?.rules) ? book.rules : asArray(book?.metrics)
const combosOf = book => [...asArray(book?.rules?.compositeRules), ...asArray(book?.compositeRules), ...asArray(book?.combinations), ...asArray(book?.combinedRules)]
export function detectRuleConflicts({ scale = '', extra = '', clingy = 50, bondMetrics = [], bondReactions = {}, rulebooks = [] } = {}) {
  const errors = [], warnings = []
  const all = [scale, extra, textOf(bondMetrics), textOf(bondReactions), textOf(rulebooks)].join(' ')
  if (/不查手机|尊重隐私|独立空间/.test(all) && (clingy >= 85 || /查岗|翻手机|定位|强制/.test(all))) errors.push('隐私边界与高粘人度或查岗、翻手机、定位、强制规则冲突。')
  if (scale === '纯爱清水' && /强占有|强制|控制欲/.test(all)) errors.push('纯爱清水尺度与强占有、强制或控制欲设定冲突。')
  if (/冷战/.test(all) && /有话直说/.test(all)) warnings.push('“冷战”与“有话直说”可能造成行为规则冲突。')
  for (const book of asArray(rulebooks)) {
    const meters = [...asArray(book?.rules?.meters), ...rulesOf(book)]
    for (const meter of meters) {
      const name = meter.name || meter.key || meter.metric || '未命名'
      const min = Number(meter.min), max = Number(meter.max)
      if (Number.isFinite(min) && Number.isFinite(max) && min > max) errors.push(`规则「${name}」阈值 min 大于 max。`)
      for (const bands of [meter.thresholds, meter.bands]) {
        const ranges = asArray(bands)
        for (const band of ranges) if (Number.isFinite(Number(band.min)) && Number.isFinite(Number(band.max)) && Number(band.min) > Number(band.max)) errors.push(`规则「${name}」分段阈值 min 大于 max。`)
        for (let i=0;i<ranges.length;i++) for (let j=i+1;j<ranges.length;j++) if (Number(ranges[i].min)<=Number(ranges[j].max) && Number(ranges[j].min)<=Number(ranges[i].max)) warnings.push(`指标「${name}」区间重叠。`)
      }
    }
    for (const combo of combosOf(book)) if (!(combo.condition || (Array.isArray(combo.conditions) && combo.conditions.length > 0)) || !(combo.instruction || combo.action)) errors.push(`组合规则「${combo.name || '未命名'}」缺少条件或指令。`)
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] }
}
export function formatRulebooksPromptBlock(rulebooks = [], generationHints = null) {
  const lines = ['【规则表与生成参数建议】']
  for (const book of asArray(rulebooks)) {
    lines.push(`规则包：${book.name || book.title || '未命名'}`)
    for (const r of [...asArray(book?.rules?.meters), ...rulesOf(book)]) {
      lines.push(`- ${r.name || r.key || r.metric || '指标'}：${r.min ?? ''}~${r.max ?? ''}；${r.instruction || r.action || ''}`)
      for (const band of [...asArray(r.thresholds), ...asArray(r.bands)]) lines.push(`  - ${band.min ?? ''}~${band.max ?? ''}：${band.instruction || ''}`)
    }
    for (const c of combosOf(book)) lines.push(`- 组合规则（${String(c.operator || 'AND').toUpperCase()}）：条件「${c.condition || asArray(c.conditions).join('；')}」→ 指令「${c.instruction || c.action || ''}」`)
  }
  const h = { ...DEFAULT_GENERATION_HINTS, ...(generationHints || {}) }
  lines.push(`生成参数建议：temperature=${h.temperature}；top_p=${h.topP}；回复长度=${h.replyLength}；连发模式=${h.burstMode}${h.notes ? `；备注=${h.notes}` : ''}`)
  return lines.join('\n')
}
