const STORAGE_KEY = 'guanwo_byok_config_v1'
const TIMEOUT_MS = 45000

export function loadByokConfig() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') || { baseUrl: '', apiKey: '', model: '' } } catch { return { baseUrl: '', apiKey: '', model: '' } } }
export function saveByokConfig(config) { const valid = validateByokConfig(config); if (!valid.ok) throw new Error(valid.message); const value = { baseUrl: normalizeUrl(config.baseUrl), apiKey: String(config.apiKey).trim(), model: String(config.model).trim() }; localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); return value }
export function clearByokConfig() { localStorage.removeItem(STORAGE_KEY) }
export function normalizeUrl(value) { return String(value || '').trim().replace(/\/+$/, '') }
export function validateByokConfig(config = {}) { const baseUrl = normalizeUrl(config.baseUrl); if (!baseUrl || !String(config.apiKey || '').trim() || !String(config.model || '').trim()) return { ok: false, message: '请填写接口地址、API Key 和模型名称' }; let url; try { url = new URL(baseUrl.includes('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`); } catch { return { ok: false, message: '接口地址不是有效 URL' } } const local = ['localhost', '127.0.0.1'].includes(url.hostname); if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return { ok: false, message: '仅支持 HTTPS 接口（本机 localhost / 127.0.0.1 可用 HTTP）' }; return { ok: true, url: url.toString() } }
function errorFor(status, fallback = '') { if (status === 401 || status === 403) return 'API Key 无效或无权限'; if (status === 429) return '请求过于频繁，请稍后重试'; if (status === 404 || status === 400) return '模型名称或接口路径不正确'; return fallback || `模型接口请求失败（${status}）` }
function endpoint(config) { const base = normalizeUrl(config.baseUrl); return base.includes('/chat/completions') ? base : `${base}/chat/completions` }
async function request(config, body, signal) {
  const controller = new AbortController(); let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, TIMEOUT_MS)
  const abort = () => controller.abort()
  if (signal?.aborted) { const error = new Error('请求已停止'); error.code = 'ABORTED'; throw error }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const response = await fetch(endpoint(config), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${String(config.apiKey).trim()}` }, body: JSON.stringify(body), signal: controller.signal })
    if (!response.ok) { const error = new Error(errorFor(response.status)); error.status = response.status; throw error }
    return response
  } catch (err) {
    if (signal?.aborted) { const error = new Error('请求已停止'); error.code = 'ABORTED'; throw error }
    if (err.name === 'AbortError' && timedOut) { const error = new Error('响应超时，可重试'); error.code = 'TIMEOUT'; throw error }
    if (err.status) throw err
    throw new Error('无法连接模型接口，请检查接口地址及跨域支持')
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
}
export async function testByokConnection(config) { const valid = validateByokConfig(config); if (!valid.ok) throw new Error(valid.message); const response = await request(config, { model: config.model, messages: [{ role: 'user', content: '请仅回复：连接成功' }], stream: false }); const data = await response.json().catch(() => null); if (!data?.choices?.[0]?.message?.content) throw new Error('接口返回格式不兼容'); return data }
export function truncateMessageHistory(messages = [], { maxChars = 12000, maxTurns = 12 } = {}) { const system = messages.find(m => m.role === 'system'); const rest = messages.filter(m => m !== system); const kept = []; let chars = system?.content?.length || 0; for (let i = rest.length - 1; i >= 0 && kept.length < maxTurns * 2; i--) { const n = rest[i]; if (chars + String(n.content || '').length > maxChars) break; kept.unshift(n); chars += String(n.content || '').length } if (system && system.content.length > maxChars) throw new Error('system prompt 超出上下文预算'); if (!system && !kept.length && messages.length) throw new Error('最小上下文超出预算'); return system ? [system, ...kept] : kept }
export async function streamByokChat({ config, messages, signal, onDelta }) {
  const valid = validateByokConfig(config); if (!valid.ok) throw new Error(valid.message); const history = truncateMessageHistory(messages)
  let response
  try { response = await request(config, { model: config.model, messages: history, stream: true }, signal) } catch (err) {
    if (signal?.aborted || err.code === 'ABORTED') throw err
    if ([400, 422, 501].includes(err.status)) response = await request(config, { model: config.model, messages: history, stream: false }, signal); else throw err
  }
  const type = response.headers.get('content-type') || ''; if (!type.includes('text/event-stream')) { const data = await response.json().catch(() => null); const text = data?.choices?.[0]?.message?.content; if (!text) throw new Error('接口返回格式不兼容'); onDelta?.(text); return text }
  const reader = response.body?.getReader(); if (!reader) throw new Error('接口返回格式不兼容'); const decoder = new TextDecoder(); let buffer = ''; let full = ''
  while (true) { const { value, done } = await reader.read(); buffer += decoder.decode(value || new Uint8Array(), { stream: !done }); const lines = buffer.split(/\r?\n/); buffer = lines.pop() || ''; for (const line of lines) { if (!line.startsWith('data:')) continue; const raw = line.slice(5).trim(); if (!raw || raw === '[DONE]') continue; let item; try { item = JSON.parse(raw) } catch { continue } const delta = item?.choices?.[0]?.delta?.content; if (delta) { full += delta; onDelta?.(delta) } } if (done) break }
  if (!full && !signal?.aborted) { const fallback = await request(config, { model: config.model, messages: history, stream: false }, signal); const data = await fallback.json().catch(() => null); const text = data?.choices?.[0]?.message?.content; if (!text) throw new Error('接口返回格式不兼容'); onDelta?.(text); return text }
  return full
}
