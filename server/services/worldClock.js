// 世界时钟（服务端副本）：从角色作息文本推导睡眠/活动时段 + 服务端权威时间偏移计算
// 作息推导（deriveSchedule）与活动时段表逐字提取自 src/utils/worldClock.js（只读切片）。
// 与前端版的差异：不读写 localStorage，时间设置与未读 Inbox 落库由路由负责。

const DEFAULT_BED = 30 // 00:30
const DEFAULT_WAKE = 7 * 60 + 30 // 07:30

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

function parseNumberToken(token) {
  if (token == null) return null
  const str = String(token).trim()
  if (!str) return null
  if (/^\d+$/.test(str)) return Number(str)
  if (str === '十') return 10
  if (str.includes('十')) {
    const [left, right] = str.split('十')
    const tens = left ? CN_DIGITS[left] : 1
    const ones = right ? CN_DIGITS[right] : 0
    if (tens == null || ones == null) return null
    return tens * 10 + ones
  }
  return CN_DIGITS[str] ?? null
}

function toMinutes(hour, minute, meridiem) {
  const h0 = Number(hour)
  if (!Number.isFinite(h0) || h0 < 0 || h0 > 24) return null
  let h = h0
  if ((meridiem === '下午' || meridiem === '晚上' || meridiem === '傍晚') && h < 12) h += 12
  let m = 0
  if (minute === '半') m = 30
  else m = Number(minute) || 0
  if (m < 0 || m > 59) m = 0
  return (h % 24) * 60 + m
}

function formatMinutes(total) {
  const normalized = ((total % 1440) + 1440) % 1440
  const h = Math.floor(normalized / 60)
  const m = normalized % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function deriveSchedule(character) {
  const rawText = String(character?.dailyHabits?.schedule || '')
  const text = rawText.replace(/\s+/g, ' ')

  // 1) 醒来时间
  let wake = null
  const wakeBeforeColon = text.match(/(凌晨|早上|早晨|上午|下午|晚上)?\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*(?:左右)?\s*(?:醒来|醒|起床)/)
  if (wakeBeforeColon) {
    wake = toMinutes(wakeBeforeColon[2], wakeBeforeColon[3], wakeBeforeColon[1])
  }
  if (wake == null) {
    const wakeBeforeDian = text.match(/(凌晨|早上|早晨|上午|下午|晚上)?\s*(\d{1,2})\s*点\s*(?:左右)?\s*(?:醒来|醒|起床)/)
    if (wakeBeforeDian) wake = toMinutes(wakeBeforeDian[2], 0, wakeBeforeDian[1])
  }
  if (wake == null) {
    const wakeAfter = text.match(
      /(?:早起|醒来|起床|补觉到|睡到)\s*(?:到|在)?\s*(凌晨|早上|早晨|上午|下午|晚上)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:(?:[:：]\s*(\d{2}))|(?:点\s*([0-9]{1,2}|半)?))?/
    )
    if (wakeAfter) {
      const h = parseNumberToken(wakeAfter[2])
      const mRaw = wakeAfter[3] ?? wakeAfter[4] ?? 0
      wake = toMinutes(h, mRaw === '半' ? '半' : mRaw, wakeAfter[1])
    }
  }
  if (wake == null) {
    if (/昼伏夜出|夜猫子| nocturnal/i.test(text)) wake = 11 * 60
    else if (/早起/.test(text)) wake = 6 * 60 + 30
    else if (/凌晨\s*(?:两点|2\s*点|2点)/.test(text)) wake = 8 * 60 + 30
    else wake = DEFAULT_WAKE
  }

  // 2) 入睡时间
  let bed = null
  const sleepClock = text.match(/(凌晨|半夜|夜里|晚上|深夜)?\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*(?:左右)?\s*(?:睡|熄灯|关灯|就寝|上床)/)
  if (sleepClock) bed = toMinutes(sleepClock[2], sleepClock[3], sleepClock[1])
  if (bed == null) {
    const sleepIntent = text.match(/(凌晨|半夜|夜里|晚上|深夜)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*点\s*(?:前|左右|半|整)?\s*[^。；，,]{0,10}?(?:睡|熄灯|关灯|就寝|上床)/)
    if (sleepIntent) bed = toMinutes(parseNumberToken(sleepIntent[2]), 0, sleepIntent[1])
  }

  // 深夜仍在活动的时间点（如「凌晨两点在客厅写歌」「凌晨两点下播」）
  let latestLate = null
  const lateRegex = /(?:凌晨|半夜|深夜)\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*点/g
  for (const m of text.matchAll(lateRegex)) {
    const h = parseNumberToken(m[1])
    if (h == null || h > 6) continue
    const mins = h * 60 + 30 // 还在忙 → 之后半小时才收工睡
    if (latestLate == null || mins > latestLate) latestLate = mins
  }
  if (bed == null && latestLate != null) {
    bed = latestLate
  } else if (bed != null && latestLate != null && latestLate >= bed + 60) {
    bed = latestLate
  }
  if (bed == null) {
    if (wake <= 7 * 60) bed = 23 * 60 + 30 // 早起型
    else if (wake >= 10 * 60) bed = 2 * 60 + 30 // 夜型
    else bed = DEFAULT_BED
  }

  // 3) 作息兜底：睡眠时长落在 4h~11h，否则回落到默认 00:30–07:30
  const sleepLength = (wake - bed + 1440) % 1440
  if (!Number.isFinite(sleepLength) || sleepLength < 240 || sleepLength > 660) {
    bed = DEFAULT_BED
    wake = DEFAULT_WAKE
  }

  return {
    bed,
    wake,
    bedLabel: formatMinutes(bed),
    wakeLabel: formatMinutes(wake),
    sleepLength: (wake - bed + 1440) % 1440,
    source: rawText,
  }
}

const ACTIVITY_PLANS = {
  c1: [
    { until: '09:30', period: 'morning', activity: '刚醒 · 在看你消息', busy: false },
    { until: '12:00', period: 'forenoon', activity: '在实验室画图', busy: true },
    { until: '13:30', period: 'noon', activity: '在食堂吃饭', busy: false },
    { until: '17:30', period: 'afternoon', activity: '在实验室', busy: true },
    { until: '19:00', period: 'evening', activity: '在便利店等你下班', busy: false },
    { until: '22:30', period: 'night', activity: '在线', busy: false },
    { until: 'wake', period: 'lateNight', activity: '在宿舍等你的晚安', busy: false },
  ],
  c2: [
    { until: '08:15', period: 'morning', activity: '在健身房', busy: true },
    { until: '09:30', period: 'morning', activity: '在给你留早餐', busy: false },
    { until: '12:00', period: 'forenoon', activity: '在事务所开会', busy: true },
    { until: '13:30', period: 'noon', activity: '在事务所 · 刚散会', busy: false },
    { until: '17:30', period: 'afternoon', activity: '在事务所', busy: true },
    { until: '19:00', period: 'evening', activity: '在楼下拐角等你', busy: false },
    { until: '22:30', period: 'night', activity: '在线', busy: false },
    { until: 'wake', period: 'lateNight', activity: '在家 · 等你先睡', busy: false },
  ],
  c3: [
    { until: '13:00', period: 'morning', activity: '刚醒 · 在找水喝', busy: false },
    { until: '17:00', period: 'afternoon', activity: '在排练室', busy: true },
    { until: '19:30', period: 'evening', activity: '在线', busy: false },
    { until: '23:00', period: 'night', activity: '在排练室调效果器', busy: true },
    { until: '01:00', period: 'lateNight', activity: '在客厅写歌', busy: false },
    { until: 'wake', period: 'lateNight', activity: '在客厅抱着吉他', busy: true },
  ],
  c4: [
    { until: '13:00', period: 'morning', activity: '刚醒 · 在阳台晒太阳', busy: false },
    { until: '17:00', period: 'afternoon', activity: '在录音室剪音频', busy: true },
    { until: '20:00', period: 'evening', activity: '在线', busy: false },
    { until: '23:00', period: 'night', activity: '在准备今晚的节目', busy: false },
    { until: 'wake', period: 'lateNight', activity: '在直播间', busy: true },
  ],
  c5: [
    { until: '10:00', period: 'morning', activity: '在律所看案卷', busy: true },
    { until: '12:30', period: 'forenoon', activity: '在开庭', busy: true },
    { until: '14:00', period: 'noon', activity: '在线', busy: false },
    { until: '18:30', period: 'afternoon', activity: '在律所开会', busy: true },
    { until: '21:00', period: 'evening', activity: '在线', busy: false },
    { until: 'wake', period: 'lateNight', activity: '在回邮件', busy: false },
  ],
  c6: [
    { until: '09:00', period: 'morning', activity: '晨起泡白茶', busy: false },
    { until: '12:00', period: 'forenoon', activity: '在画廊布展', busy: true },
    { until: '14:00', period: 'noon', activity: '在线', busy: false },
    { until: '18:00', period: 'afternoon', activity: '在画廊', busy: true },
    { until: '21:30', period: 'evening', activity: '在线', busy: false },
    { until: 'wake', period: 'night', activity: '在家 · 等你的消息', busy: false },
  ],
}

function offsetFromWake(clockStr, wake) {
  const [h, m] = String(clockStr).split(':').map(Number)
  return ((h * 60 + (m || 0) - wake) % 1440 + 1440) % 1440
}

function genericPlan(awakeLen) {
  return [
    { until: Math.max(30, Math.round(awakeLen * 0.1)), period: 'morning', activity: '刚醒 · 在看你消息', busy: false },
    { until: Math.round(awakeLen * 0.45), period: 'forenoon', activity: '在忙手头的事', busy: true },
    { until: Math.round(awakeLen * 0.62), period: 'afternoon', activity: '在线', busy: false },
    { until: Math.round(awakeLen * 0.85), period: 'evening', activity: '在线', busy: false },
    { until: awakeLen, period: 'night', activity: '在线', busy: false },
  ]
}

function resolveActivity(character, schedule, sinceWake, awakeLen) {
  const preset = ACTIVITY_PLANS[character?.id]
  let prev = 0
  if (preset) {
    let lastEntry = null
    for (const entry of preset) {
      let end
      if (typeof entry.until === 'number') end = entry.until
      else if (entry.until === 'wake') end = awakeLen
      else end = offsetFromWake(entry.until, schedule.wake)
      if (end <= prev || end > awakeLen) end = awakeLen
      lastEntry = { ...entry, end }
      if (sinceWake < end) return lastEntry
      prev = end
    }
    return lastEntry || preset[preset.length - 1]
  }
  const plan = genericPlan(awakeLen)
  let cursor = 0
  for (const entry of plan) {
    const end = entry.until
    if (sinceWake < end || end >= awakeLen) return { ...entry, end: Math.max(end, cursor + 1) }
    cursor = end
  }
  return plan[plan.length - 1]
}

function nextWakeDate(now, wake) {
  const d = new Date(now.getTime())
  d.setHours(Math.floor(wake / 60), wake % 60, 0, 0)
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
  return d
}

/**
 * 角色此刻在世界里的状态（对齐前端 getWorldState）。
 * @param {object} character
 * @param {Date} now 生效的世界时间（已含模拟偏移）
 * @param {{ immersive?: boolean }} options immersive=false 表示关闭「时间沉浸」，角色永远在线
 */
export function getWorldState(character, now = new Date(), options = {}) {
  const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const immersive = options.immersive !== false
  const schedule = deriveSchedule(character)
  const awakeLen = (schedule.bed - schedule.wake + 1440) % 1440 || 1440

  if (!immersive) {
    return {
      awake: true, period: 'online', activity: '在线', busy: false,
      nextWakeAt: null, canReply: true, label: '在线', alwaysOnline: true,
      minutesSinceWake: null, schedule,
    }
  }

  const minutesOfDay = date.getHours() * 60 + date.getMinutes()
  const sinceWake = (minutesOfDay - schedule.wake + 1440) % 1440
  const sleeping = sinceWake >= awakeLen

  if (sleeping) {
    return {
      awake: false, period: 'sleep', activity: '睡着了', busy: false,
      nextWakeAt: nextWakeDate(date, schedule.wake), canReply: false,
      label: `睡着了 · 约 ${schedule.wakeLabel} 醒`, alwaysOnline: false,
      minutesSinceWake: null, schedule,
    }
  }

  const entry = resolveActivity(character, schedule, sinceWake, awakeLen)
  const activity = entry.activity || '在线'
  return {
    awake: true, period: entry.period || 'online', activity,
    busy: Boolean(entry.busy), nextWakeAt: nextWakeDate(date, schedule.wake),
    canReply: true, label: entry.busy ? `${activity} · 有点忙` : activity,
    alwaysOnline: false, minutesSinceWake: sinceWake, schedule,
  }
}

/** 服务端权威「生效世界时间」：无模拟时=服务器时间；有模拟时=模拟起点 + 已流逝真实时间 */
export function computeEffectiveNowMs({ immersive = true, sim = null, serverNowMs = Date.now() } = {}) {
  if (!immersive) return serverNowMs
  if (!sim || !Number.isFinite(sim.realBase) || !Number.isFinite(sim.fakeBase)) return serverNowMs
  return Math.round(sim.fakeBase + (serverNowMs - sim.realBase))
}
