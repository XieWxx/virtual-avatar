import { apiRequest, getSessionKey, captureSessionSnapshot, isSessionSnapshotActive, isBackendOnline, isOfflineError } from './apiClient'

export const ASSETS_UPDATED_EVENT = 'guanwo:assets-updated'
const kinds = { userPersonas: '/api/user-personas', lorebooks: '/api/lorebooks', rulebooks: '/api/rulebooks', stageTemplates: '/api/stage-templates' }
const keyFor = kind => `guanwo:assets:${kind}:${getSessionKey()}`
const read = kind => {
  try { const value = JSON.parse(localStorage.getItem(keyFor(kind)) || '[]'); return Array.isArray(value) ? value : [] } catch { return [] }
}
const write = (kind, items, key = getSessionKey()) => {
  if (key !== getSessionKey()) return items
  localStorage.setItem(keyFor(kind), JSON.stringify(items))
  window.dispatchEvent(new CustomEvent(ASSETS_UPDATED_EVENT, { detail: { kind, sessionKey: key } }))
  return items
}
const online = () => isBackendOnline()
const idPath = (kind, id) => `${kinds[kind]}/${encodeURIComponent(id)}`
async function sync(kind) {
  const snap = captureSessionSnapshot()
  if (!online() || snap.pendingLogout) return read(kind)
  try {
    const data = await apiRequest(kinds[kind], { sessionSnapshot: snap })
    const items = Array.isArray(data) ? data : data[kind] || data.items || []
    return isSessionSnapshotActive(snap) ? write(kind, items, getSessionKey()) : []
  } catch (err) { if (!isSessionSnapshotActive(snap)) return []; if (!isOfflineError(err)) throw err; return read(kind) }
}
async function mutate(kind, method, path, body, local) {
  const snap = captureSessionSnapshot()
  if (online() && !snap.pendingLogout) {
    try {
      const data = await apiRequest(path, { method, body, sessionSnapshot: snap })
      if (!isSessionSnapshotActive(snap)) return null
      await sync(kind)
      return data?.template || data?.stageTemplate || data?.userPersona || data?.lorebook || data?.rulebook || data?.[kind.slice(0, -1)] || data?.item || data
    } catch (err) { if (!isSessionSnapshotActive(snap)) return null; if (!isOfflineError(err)) throw err }
  }
  if (!isSessionSnapshotActive(snap)) return null
  const result = local(read(kind))
  write(kind, result.items, getSessionKey())
  return result.value
}
const create = (kind, input) => mutate(kind, 'POST', kinds[kind], input, items => {
  const value = { ...input, id: `local-${crypto.randomUUID()}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  return { items: [...items, value], value }
})
const update = (kind, id, input) => mutate(kind, 'PATCH', idPath(kind, id), input, items => {
  const value = { ...items.find(item => item.id === id), ...input, id, updatedAt: new Date().toISOString() }
  return { items: items.map(item => item.id === id ? value : item), value }
})
const remove = (kind, id) => mutate(kind, 'DELETE', idPath(kind, id), undefined, items => ({ items: items.filter(item => item.id !== id), value: null }))
const attach = (kind, personaId, ids = []) => {
  const nextIds = Array.isArray(ids) ? ids : []
  return mutate(kind, 'PUT', `/api/personas/${encodeURIComponent(personaId)}/${kind}`, { [`${kind.slice(0, -1)}Ids`]: nextIds }, items => ({ items, value: nextIds }))
}
export const getUserPersonas = () => read('userPersonas')
export const syncUserPersonasFromApi = () => sync('userPersonas')
export const createUserPersona = input => create('userPersonas', input)
export const updateUserPersona = (id, input) => update('userPersonas', id, input)
export const deleteUserPersona = id => remove('userPersonas', id)
export const setDefaultUserPersona = id => mutate('userPersonas', 'PUT', `${idPath('userPersonas', id)}/default`, undefined, items => {
  const next = items.map(item => ({ ...item, isDefault: item.id === id }))
  return { items: next, value: next.find(item => item.id === id) || null }
})
export const getDefaultUserPersona = () => getUserPersonas().find(item => item.isDefault) || null
export const getLorebooks = () => read('lorebooks')
export const syncLorebooksFromApi = () => sync('lorebooks')
export const createLorebook = input => create('lorebooks', input)
export const updateLorebook = (id, input) => update('lorebooks', id, input)
export const deleteLorebook = id => remove('lorebooks', id)
export const attachPersonaLorebooks = (personaId, lorebookIds) => attach('lorebooks', personaId, lorebookIds)
export const exportLorebookFromApi = id => apiRequest(`${idPath('lorebooks', id)}/export`)
export const getRulebooks = () => read('rulebooks')
export const syncRulebooksFromApi = () => sync('rulebooks')
export const createRulebook = input => create('rulebooks', input)
export const updateRulebook = (id, input) => update('rulebooks', id, input)
export const deleteRulebook = id => remove('rulebooks', id)
export const attachPersonaRulebooks = (personaId, rulebookIds) => attach('rulebooks', personaId, rulebookIds)
export const validateRulebookViaApi = payload => apiRequest('/api/rulebooks/validate', { method: 'POST', body: payload })
export const getStageTemplates = () => read('stageTemplates')
export const syncStageTemplatesFromApi = () => sync('stageTemplates')
export const syncAllAssetsFromApi = () => Promise.all([syncUserPersonasFromApi(), syncLorebooksFromApi(), syncRulebooksFromApi(), syncStageTemplatesFromApi()])
export const createStageTemplate = input => create('stageTemplates', input)
export const updateStageTemplate = (id, input) => update('stageTemplates', id, input)
export const deleteStageTemplate = id => remove('stageTemplates', id)
const versionsPath = id => `/api/personas/${encodeURIComponent(id)}/versions`
export const listPersonaVersions = personaId => apiRequest(versionsPath(personaId))
export const createPersonaVersion = (personaId, payload) => apiRequest(versionsPath(personaId), { method: 'POST', body: payload })
export const getPersonaVersion = (personaId, version) => apiRequest(`${versionsPath(personaId)}/${encodeURIComponent(version)}`)
export const rollbackPersonaVersion = (personaId, targetVersion) => apiRequest(`/api/personas/${encodeURIComponent(personaId)}/rollback`, { method: 'POST', body: { targetVersion } })
