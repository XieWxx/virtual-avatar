import { getSessionTag } from './apiClient'

export const LOCATION_CONTEXT_KEY = 'guanwo_location_context_v1'
export const LOCATION_CONTEXT_EVENT = 'guanwo:location-context-updated'

export function weatherLabel(code) {
  const labels = { 0: '晴', 1: '大部晴朗', 2: '局部多云', 3: '阴', 45: '雾', 48: '雾凇', 51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨', 71: '小雪', 73: '中雪', 75: '大雪', 80: '阵雨', 81: '中阵雨', 82: '强阵雨', 95: '雷雨', 96: '雷雨伴冰雹', 99: '强雷雨伴冰雹' }
  return labels[Number(code)] || `天气代码 ${code}`
}

const EMPTY = { enabled: false, location: null, weather: null, error: '' }
const storageKey = () => `${LOCATION_CONTEXT_KEY}:${getSessionTag()}`

function read() {
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey()) || 'null')
    return value && typeof value === 'object' ? { ...EMPTY, ...value } : { ...EMPTY }
  } catch {
    return { ...EMPTY }
  }
}

function write(value) {
  const next = { ...EMPTY, ...value }
  try { window.localStorage.setItem(storageKey(), JSON.stringify(next)); window.dispatchEvent(new CustomEvent(LOCATION_CONTEXT_EVENT)) } catch {}
  return next
}

export function getLocationContext() { return read() }
export function setLocationContext(value) { return write(value) }

export async function fetchWeather(latitude, longitude) {
  const params = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude),
    current: 'temperature_2m,weather_code', timezone: 'auto',
  })
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`)
  if (!response.ok) throw new Error('天气服务暂时不可用')
  const data = await response.json()
  if (!data.current) throw new Error('天气服务未返回当前天气')
  return { temperature: data.current.temperature_2m, unit: data.current_units?.temperature_2m || '°C', code: data.current.weather_code, timezone: data.timezone || 'auto' }
}

export async function searchLocations(query) {
  const params = new URLSearchParams({ name: query.trim(), count: '5', language: 'zh', format: 'json' })
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`)
  if (!response.ok) throw new Error('地区搜索暂时不可用')
  const data = await response.json()
  return Array.isArray(data.results) ? data.results : []
}

export async function resolveLocation(location) {
  const weather = await fetchWeather(location.latitude, location.longitude)
  return { location, weather, weatherFetchedAt: Date.now(), enabled: true, error: '' }
}

export function browserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('当前浏览器不支持定位')); return }
    navigator.geolocation.getCurrentPosition(
      position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, name: '当前位置' }),
      () => reject(new Error('定位被拒绝或暂时不可用，请改用手动选地区')), { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    )
  })
}

export function formatLocationContext(context) {
  if (!context?.enabled || !context.location || !context.weather) return ''
  const { location, weather } = context
  return `【用户所在地区上下文】地区：${location.name || '当前位置'}（时区 ${weather.timezone || 'auto'}）；当前时间：${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: weather.timezone === 'auto' ? undefined : weather.timezone }).format(new Date())}；天气：${weatherLabel(weather.code)}，${weather.temperature}${weather.unit}。仅用于本轮互动氛围与时间判断，不替用户发言或行动。`
}
