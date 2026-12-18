import { apiRequest, getSessionKey, getSessionToken, isOfflineError, isPendingLogout } from './apiClient'

export const COLLECTIONS_UPDATED_EVENT = 'collections-updated'
const storageKey = () => `persona-collections:${getSessionKey()}`
const read = () => {
  try { return JSON.parse(localStorage.getItem(storageKey()) || '[]') } catch { return [] }
}
const write = (items, key = getSessionKey()) => {
  if (key !== getSessionKey()) return items
  localStorage.setItem(storageKey(), JSON.stringify(items))
  window.dispatchEvent(new CustomEvent(COLLECTIONS_UPDATED_EVENT, { detail: { sessionKey: key } }))
  return items
}
export const getCollections = () => read()
export async function syncCollectionsFromApi() {
  const key = getSessionKey()
  if (!getSessionToken() || isPendingLogout()) return read()
  try {
    const data = await apiRequest('/api/collections')
    return write(data.collections || data.items || [], key)
  } catch { return read() }
}
async function mutate(method, path, body, local) {
  const key = getSessionKey()
  if (getSessionToken() && !isPendingLogout()) {
    try {
      const data = await apiRequest(path, { method, body })
      if (key !== getSessionKey()) return null
      await syncCollectionsFromApi()
      return data.collection || null
    } catch (err) { if (!isOfflineError(err) && getSessionToken() && !isPendingLogout()) throw err }
  }
  const result = local(read())
  write(result.items, key)
  return result.collection
}
export const createCollection = (input) => mutate('POST', '/api/collections', input, items => {
  const name = String(input.name || '').trim()
  if (name.length < 1 || name.length > 24) throw new Error('收藏夹名称需为 1-24 字')
  if (items.length >= 20) throw new Error('最多创建 20 个收藏夹')
  const collection = { id: `local-${crypto.randomUUID()}`, name, description: input.description || '', moodTag: input.moodTag || '', isDefault: false, itemCount: 0, personaIds: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  return { items: [...items, collection], collection }
})
export const updateCollection = (id, input) => mutate('PATCH', `/api/collections/${encodeURIComponent(id)}`, input, items => {
  if (input.name !== undefined && (String(input.name).trim().length < 1 || String(input.name).trim().length > 24)) throw new Error('收藏夹名称需为 1-24 字')
  const collection = { ...items.find(c => c.id === id), ...input, updatedAt: new Date().toISOString() }
  return { items: items.map(c => c.id === id ? collection : c), collection }
})
export const deleteCollection = (id) => mutate('DELETE', `/api/collections/${encodeURIComponent(id)}`, undefined, items => ({ items: items.filter(c => c.id !== id), collection: null }))
export const addPersonaToCollection = (id, personaId, note = '') => mutate('PUT', `/api/collections/${encodeURIComponent(id)}/items`, { personaId, note }, items => {
  const collection = items.find(c => c.id === id)
  if (!collection) return { items, collection: null }
  const personaIds = [...new Set([...(collection.personaIds || []), personaId])]
  const next = { ...collection, personaIds, itemCount: personaIds.length }
  return { items: items.map(c => c.id === id ? next : c), collection: next }
})
export const removePersonaFromCollection = (id, personaId, { removeSave = false } = {}) => mutate('DELETE', `/api/collections/${encodeURIComponent(id)}/items/${encodeURIComponent(personaId)}${removeSave ? '?removeSave=1' : ''}`, undefined, items => {
  const collection = items.find(c => c.id === id)
  if (!collection) return { items, collection: null }
  const personaIds = (collection.personaIds || []).filter(p => p !== personaId)
  const next = { ...collection, personaIds, itemCount: personaIds.length }
  return { items: items.map(c => c.id === id ? next : c), collection: next }
})
