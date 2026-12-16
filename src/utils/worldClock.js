// 角色「世界时钟」：从作息文字推导睡眠/活动时段、时间沉浸设置、模拟时间、睡眠期间未读 inbox。
// 纯前端原型模拟，时间状态全部存 localStorage。
//
// 后端对接（阶段二）：在线时以服务端为真源
// - GET  /api/world-clock/state  → 时间沉浸与模拟时间设置
// - GET  /api/inbox              → 离线未读消息
// - PUT  /api/world-clock/settings
// - POST /api/inbox/:personaId/messages · DELETE /api/inbox/:personaId
import { apiRequest, isBackendOnline, captureSessionSnapshot, isSessionSnapshotActive, readSessionCache, writeSessionCache } from './apiClient'

export const TIME_SETTINGS_STORAGE_KEY = 'guanwo_time_settings_v1'
export const UNREAD_INBOX_STORAGE_KEY = 'guanwo_unread_inbox_v1'
export const WORLD_CLOCK_EVENT = 'guanwo:world-clock-updated'

const DEFAULT_BED = 30 // 00:30
const DEFAULT_WAKE = 7 * 60 + 30 // 07:30

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

function readJson(key, fallback, snap = captureSessionSnapshot()) {
  return readSessionCache(key, snap)?.value ?? fallback
}

function writeJson(key, value, snap) {
  return writeSessionCache(key, { value }, snap)
}

function dispatchWorldEvent() {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(WORLD_CLOCK_EVENT))
    }
  } catch {
    // ignore
  }
}

/* ---------------- 文本时间解析 ---------------- */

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

export function formatMinutes(total) {
  const normalized = ((total % 1440) + 1440) % 1440
  const h = Math.floor(normalized / 60)
  const m = normalized % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function formatHHMM(date) {
  const d = date instanceof Date ? date : new Date(date)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * 从角色 dailyHabits.schedule 文本推导作息（分钟数）：
 * - 醒来时间：识别「早上 7:40 醒来」「早起 6:45」「补觉到上午十一点」等写法
 * - 入睡时间：识别「凌晨 1 点前……睡」「凌晨两点……」等写法，否则按早起/夜型给默认值
 * - 最后做 4h~11h 的睡眠时长兜底，异常时回落到默认 00:30–07:30
 */
export function deriveSchedule(character) {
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

/* ---------------- 活动时段 ---------------- */

// until: 时钟 HH:MM 或 'wake'（睡前一站）；wake 之前的时段自动按角色作息对齐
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
 * 角色此刻在世界里的状态。
 * @param {object} character
 * @param {Date} now
 * @param {{ immersive?: boolean }} options immersive=false 表示关闭「时间沉浸」，角色永远在线
 * @returns {{awake:boolean, period:string, activity:string, busy:boolean, nextWakeAt:Date|null, canReply:boolean, label:string, alwaysOnline:boolean, minutesSinceWake:number|null, schedule:object}}
 */
export function getWorldState(character, now = new Date(), options = {}) {
  const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const immersive = options.immersive !== false
  const schedule = deriveSchedule(character)
  const awakeLen = (schedule.bed - schedule.wake + 1440) % 1440 || 1440

  if (!immersive) {
    return {
      awake: true,
      period: 'online',
      activity: '在线',
      busy: false,
      nextWakeAt: null,
      canReply: true,
      label: '在线',
      alwaysOnline: true,
      minutesSinceWake: null,
      schedule,
    }
  }

  const minutesOfDay = date.getHours() * 60 + date.getMinutes()
  const sinceWake = (minutesOfDay - schedule.wake + 1440) % 1440
  const sleeping = sinceWake >= awakeLen

  if (sleeping) {
    return {
      awake: false,
      period: 'sleep',
      activity: '睡着了',
      busy: false,
      nextWakeAt: nextWakeDate(date, schedule.wake),
      canReply: false,
      label: `睡着了 · 约 ${schedule.wakeLabel} 醒`,
      alwaysOnline: false,
      minutesSinceWake: null,
      schedule,
    }
  }

  const entry = resolveActivity(character, schedule, sinceWake, awakeLen)
  const activity = entry.activity || '在线'
  return {
    awake: true,
    period: entry.period || 'online',
    activity,
    busy: Boolean(entry.busy),
    nextWakeAt: nextWakeDate(date, schedule.wake),
    canReply: true,
    label: entry.busy ? `${activity} · 有点忙` : activity,
    alwaysOnline: false,
    minutesSinceWake: sinceWake,
    schedule,
  }
}

/* ---------------- 时间设置：跟随本机 / 模拟时间 ---------------- */

export function getTimeSettings() {
  const raw = readJson(TIME_SETTINGS_STORAGE_KEY, null)
  const immersive = raw?.immersive !== false
  const sim = raw?.sim && Number.isFinite(raw.sim.realBase) && Number.isFinite(raw.sim.fakeBase) ? raw.sim : null
  return { immersive, sim }
}

function saveTimeSettings(settings) {
  const snap = captureSessionSnapshot()
  if (writeJson(TIME_SETTINGS_STORAGE_KEY, settings, snap)) dispatchWorldEvent()
  syncTimeSettingsToApi(settings, snap)
  return getTimeSettings()
}

/** 在线时把时间设置同步到服务端（离线静默跳过） */
function syncTimeSettingsToApi(settings, snap) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap)) return
  const payload = {
    immersive: Boolean(settings?.immersive),
    sim:
      settings?.sim && Number.isFinite(settings.sim.realBase) && Number.isFinite(settings.sim.fakeBase)
        ? { realBase: Math.round(settings.sim.realBase), fakeBase: Math.round(settings.sim.fakeBase) }
        : null,
  }
  apiRequest('/api/world-clock/settings', { method: 'PUT', body: payload, sessionSnapshot: snap })
    .then(res => {
      if (res?.settings && writeJson(TIME_SETTINGS_STORAGE_KEY, res.settings, snap)) dispatchWorldEvent()
    })
    .catch(() => {
      // 离线 / 失败时保留本地设置
    })
}

/**
 * 拉取服务端世界时钟设置与离线未读 Inbox，并回写本地缓存。
 * @returns {Promise<{settings:object, byPersona:object}|null>}
 */
export async function syncWorldClockFromApi(isLive = () => true) {
  const snap = captureSessionSnapshot()
  if (!isBackendOnline() || snap.pendingLogout || !isLive()) return null
  try {
    const [stateRes, inboxRes] = await Promise.all([
      apiRequest('/api/world-clock/state', { sessionSnapshot: snap }),
      apiRequest('/api/inbox', { sessionSnapshot: snap }),
    ])
    if (!isSessionSnapshotActive(snap) || !isLive()) return null
    if (stateRes?.settings) {
      writeJson(TIME_SETTINGS_STORAGE_KEY, stateRes.settings, snap)
    }
    if (!isSessionSnapshotActive(snap) || !isLive()) return null
    if (inboxRes?.byPersona && typeof inboxRes.byPersona === 'object') {
      writeJson(UNREAD_INBOX_STORAGE_KEY, inboxRes.byPersona, snap)
    }
    if (!isSessionSnapshotActive(snap) || !isLive()) return null
    dispatchWorldEvent()
    return { settings: stateRes?.settings || null, byPersona: inboxRes?.byPersona || {} }
  } catch {
    return null
  }
}

export function setTimeImmersive(immersive) {
  const current = getTimeSettings()
  return saveTimeSettings({ ...current, immersive: Boolean(immersive) })
}

/** 用某个具体时刻作为模拟时间起点（之后仍会随真实时间流动） */
export function setSimulatedTime(dateOrDate) {
  const fake = dateOrDate instanceof Date ? new Date(dateOrDate.getTime()) : new Date(dateOrDate)
  if (Number.isNaN(fake.getTime())) return getTimeSettings()
  const current = getTimeSettings()
  return saveTimeSettings({
    ...current,
    sim: { realBase: Date.now(), fakeBase: fake.getTime() },
  })
}

/** 按今天的 HH:MM 设置模拟时间 */
export function setSimulatedTimeAtClock(hhmm, now = new Date()) {
  const match = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return getTimeSettings()
  const fake = new Date(now.getTime())
  fake.setHours(Number(match[1]), Number(match[2]), 0, 0)
  return setSimulatedTime(fake)
}

export function clearSimulatedTime() {
  const current = getTimeSettings()
  return saveTimeSettings({ ...current, sim: null })
}

export function isSimulatingTime() {
  return Boolean(getTimeSettings().sim)
}

/** 当前生效的“世界时间”：无模拟时=本机时间，有模拟时=模拟起点 + 已流逝的真实时间 */
export function getEffectiveNow() {
  const { sim } = getTimeSettings()
  if (!sim) return new Date()
  return new Date(sim.fakeBase + (Date.now() - sim.realBase))
}

/** 读取设置后的便捷封装：一次拿到当前世界状态 */
export function getEffectiveWorldState(character, now = null) {
  const settings = getTimeSettings()
  return getWorldState(character, now || getEffectiveNow(), { immersive: settings.immersive })
}

/** 下一次醒来时刻（用于「跳到醒来时间」演示） */
export function getNextWakeDate(character, from = new Date()) {
  const schedule = deriveSchedule(character)
  return nextWakeDate(from, schedule.wake)
}

/** 下一次入睡时刻（用于「跳到睡前」演示） */
export function getNextSleepDate(character, from = new Date()) {
  const schedule = deriveSchedule(character)
  const d = new Date(from.getTime())
  d.setHours(Math.floor(schedule.bed / 60), schedule.bed % 60, 0, 0)
  if (d.getTime() <= from.getTime()) d.setDate(d.getDate() + 1)
  return d
}

/* ---------------- 睡眠期间未读 inbox（按角色隔离，带时间戳） ---------------- */

function readInboxStore(snap = captureSessionSnapshot()) {
  const store = readJson(UNREAD_INBOX_STORAGE_KEY, {}, snap)
  return store && typeof store === 'object' ? store : {}
}

export function getInbox(charId) {
  if (!charId) return []
  const list = readInboxStore()[charId]
  return Array.isArray(list) ? list : []
}

export function addInboxMessage(charId, text, isLive = () => true) {
  const snap = captureSessionSnapshot()
  if (!charId || !isLive()) return []
  const store = { ...readInboxStore(snap) }
  const item = {
    id: `offline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text: String(text || ''),
    at: Date.now(),
  }
  const next = [...(Array.isArray(store[charId]) ? store[charId] : []), item]
  store[charId] = next
  if (isLive() && writeJson(UNREAD_INBOX_STORAGE_KEY, store, snap) && isLive()) dispatchWorldEvent()
  syncAddInboxToApi(charId, item.text, snap, isLive)
  return next
}

export function clearInbox(charId, isLive = () => true) {
  const snap = captureSessionSnapshot()
  if (!charId || !isLive()) return
  const store = { ...readInboxStore(snap) }
  if (!store[charId]) return
  delete store[charId]
  if (isLive() && writeJson(UNREAD_INBOX_STORAGE_KEY, store, snap) && isLive()) dispatchWorldEvent()
  syncClearInboxToApi(charId, snap, isLive)
}

export function getAllInboxes() {
  return readInboxStore()
}

/* ---------------- 服务端同步（在线时以服务端为真源） ---------------- */

function syncAddInboxToApi(charId, text, snap, isLive) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap) || !isLive()) return
  apiRequest(`/api/inbox/${encodeURIComponent(charId)}/messages`, {
    sessionSnapshot: snap,
    method: 'POST',
    body: { text: String(text || '') },
  })
    .then(res => {
      if (!isSessionSnapshotActive(snap) || !isLive()) return
      if (Array.isArray(res?.items)) {
        const store = { ...readInboxStore(snap) }
        store[charId] = res.items
        if (isLive() && writeJson(UNREAD_INBOX_STORAGE_KEY, store, snap) && isLive()) dispatchWorldEvent()
      }
    })
    .catch(() => {
      // 离线 / 失败时保留本地乐观写入
    })
}

function syncClearInboxToApi(charId, snap, isLive) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap) || !isLive()) return
  apiRequest(`/api/inbox/${encodeURIComponent(charId)}`, { method: 'DELETE', sessionSnapshot: snap })
    .then(() => {
      if (!isSessionSnapshotActive(snap) || !isLive()) return
      const store = { ...readInboxStore(snap) }
      if (store[charId]) {
        delete store[charId]
        if (isLive() && writeJson(UNREAD_INBOX_STORAGE_KEY, store, snap) && isLive()) dispatchWorldEvent()
      }
    })
    .catch(() => {
      // ignore
    })
}

/* ---------------- 「刚醒补回」与「醒来问候」文案 ---------------- */

function summarizeUnread(unread) {
  const list = Array.isArray(unread) ? unread : []
  const count = list.length
  const lastText = String(list[count - 1]?.text || '').replace(/\s+/g, ' ').trim()
  const snippet = lastText.length > 16 ? `${lastText.slice(0, 16)}…` : lastText
  return { count, snippet }
}

const WAKE_REPLY_TEMPLATES = {
  c1: ({ count, snippet }) =>
    `（刚醒，头发还乱着就摸过手机，眯着眼把消息一条条翻完）我刚醒才看到……${
      count > 1 ? `你一口气发了 ${count} 条，我每条都看了。` : `你半夜发的那句「${snippet}」我看到了。`
    }下次睡不着就直接找我，别一个人憋到那么晚……姐姐，你昨晚到底几点才睡的？`,
  c2: ({ count, snippet }) =>
    `（摘下眼镜捏了捏眉心，把手机里的消息从头翻到尾）我刚醒才看到。${
      count > 1 ? `${count} 条都看完了。` : `「${snippet}」，我看到了。`
    }半夜不睡发这些，是存心让我一早心疼？……过来，醒了先回我一句。`,
  c3: ({ count, snippet }) =>
    `（刚醒，头发翘着，盯着屏幕愣了两秒才把消息翻完）……我刚醒才看到。${
      count > 1 ? `你半夜发了 ${count} 条，我都看了。` : `你半夜发「${snippet}」是什么意思？`
    }谁让你不睡的，手机拿来，我先看看你昨晚几点睡的。`,
  c4: ({ count, snippet }) =>
    `（刚醒，声音还有点哑，把消息一条条看完才慢慢回你）我刚醒才看到……${
      count > 1 ? `你发了 ${count} 条，我都认真看完了。` : `「${snippet}」，我看到了。`
    }怎么不早点叫我，一个人熬到那么晚。先喝口温水，醒了就跟我说一声。`,
  c5: ({ count, snippet }) =>
    `（刚醒，捏着手机把消息翻完，眉梢挑了一下）我刚醒才看到。${
      count > 1 ? `一晚上 ${count} 条，你倒是挺会给我留作业。` : `「${snippet}」——半夜发这个，是想让我一醒来就输给你？`
    }行，醒了就接着聊，这次我认真接招。`,
  c6: ({ count, snippet }) =>
    `（刚醒，披着开衫坐在床边，把你的消息一条条看完）我刚醒才看到……${
      count > 1 ? `发了 ${count} 条，我每条都读完了。` : `你半夜说「${snippet}」，我看到了。`
    }怎么不叫醒我，一个人扛到那么晚。醒了先来我这儿，让我看看你有没有好好睡。`,
}

export function buildWakeUpReply(character, unread) {
  const info = summarizeUnread(unread)
  if (info.count === 0) return ''
  const template = WAKE_REPLY_TEMPLATES[character?.id]
  if (template) return template(info)
  return `（刚醒，揉着眼把手机里的消息从头翻了一遍）我刚醒才看到……${
    info.count > 1 ? `你发了 ${info.count} 条，我每条都看了。` : `你说的「${info.snippet}」我看到了。`
  }让你等了一晚上，醒了就回我一句，好不好？`
}

const WAKE_GREETING_TEMPLATES = {
  c1: '（刚醒，头发还乱着，一看见手机就弯起眼睛）醒了没？我刚睁眼就来找你了……姐姐，早安。',
  c2: '（刚醒，把眼镜戴上，顺手给你发了条消息）醒了没。早安，记得吃早饭。',
  c3: '（刚醒，声音还哑着，别别扭扭地发了条消息）……醒了没？我不是特意等你啊，就是刚好醒了。',
  c4: '（刚醒，把窗户拉开一条缝，声音轻轻的）醒了没？昨晚睡得好不好，先喝口温水再起床。',
  c5: '（刚醒，靠在床头发了条消息）醒了没？今天第一局，我可不会让你。',
  c6: '（刚醒，披着开衫坐在床边）醒了没，宝宝？昨晚睡得好不好，过来让我看看。',
}

export function buildWakeGreeting(character) {
  return WAKE_GREETING_TEMPLATES[character?.id] || '（刚醒，揉了揉眼睛）醒了没？我刚睁眼就想到你了，早安。'
}

// 页面卸载/切走时保留的简短时间标签，方便调试与说明
export function describeSchedule(character) {
  const s = deriveSchedule(character)
  return `睡 ${s.bedLabel}–${s.wakeLabel}`
}
