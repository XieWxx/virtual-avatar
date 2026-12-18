import { apiRequest } from './apiClient'

export const fetchTagSuggestions = personaId => apiRequest(`/api/personas/${encodeURIComponent(personaId)}/tag-suggestions`)
export const submitTagSuggestion = (personaId, tag) => apiRequest(`/api/personas/${encodeURIComponent(personaId)}/tag-suggestions`, { method: 'POST', body: { tag } })
export const voteTagSuggestion = (suggestionId, active = true) => apiRequest(`/api/tag-suggestions/${encodeURIComponent(suggestionId)}/vote`, { method: 'POST', body: { active } })
export const reviewTagSuggestion = (suggestionId, decision, note = '') => apiRequest(`/api/tag-suggestions/${encodeURIComponent(suggestionId)}/review`, { method: 'POST', body: { decision, note } })

export const fetchRankings = ({ window = '7d', sort = 'hot', limit = 20, offset = 0 } = {}) => apiRequest('/api/rankings', { query: { window, sort, limit, offset } })
export const fetchCreatorAnalytics = () => apiRequest('/api/creator/analytics')

export const fetchMarketAssets = ({ kind = 'all', q = '', sort = 'popular', limit = 30, offset = 0 } = {}) => apiRequest('/api/market/assets', { query: { kind, q, sort, limit, offset } })
export const fetchMarketAssetDetail = (kind, id) => apiRequest(`/api/market/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`)
export const cloneMarketAsset = (kind, id, title) => apiRequest(`/api/market/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/clone`, { method: 'POST', body: title ? { title } : {} })

export const fetchAdminTagSuggestions = (status = 'pending', options = {}) => apiRequest('/api/admin/tag-suggestions', { ...options, query: { status, ...(options.query || {}) } })
export const reviewAdminTagSuggestion = (suggestionId, decision, note = '', options = {}) => apiRequest(`/api/tag-suggestions/${encodeURIComponent(suggestionId)}/review`, { ...options, method: 'POST', body: { decision, note } })
export const fetchAdminMarketAssets = ({ kind = 'all', status = 'all' } = {}, options = {}) => apiRequest('/api/admin/assets', { ...options, query: { kind, status, ...(options.query || {}) } })
export const reviewAdminMarketAsset = (kind, id, decision, reason = '', options = {}) => apiRequest(`/api/admin/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/review`, { ...options, method: 'POST', body: { decision, reason } })
