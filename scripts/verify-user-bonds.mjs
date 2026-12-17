import assert from 'node:assert/strict'

const values = new Map([['guanwo_session_token_v1', 'verify-local-bonds-token']])
const storage = {
  getItem: key => values.has(key) ? values.get(key) : null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: key => values.delete(key),
}

globalThis.window = {
  localStorage: storage,
  addEventListener() {},
  dispatchEvent() {},
  CustomEvent: class CustomEvent { constructor(type) { this.type = type } },
}
globalThis.CustomEvent = window.CustomEvent

const { captureSessionSnapshot, writeSessionCache } = await import('../src/utils/apiClient.js')
const { getAllUserBonds, getUserBond, USER_BONDS_STORAGE_KEY } = await import('../src/utils/userBonds.js')

const character = {
  id: 'verify-legacy-group',
  typeLabel: '群像',
  bondSchema: [{ key: 'favorite', label: '偏爱', initialValue: 41, isCustom: true }],
  groupCast: [{ name: '甲', relation: '主角' }, { name: '乙', relation: '新成员' }],
}
const existing = {
  personaId: character.id,
  userId: 'u_verify',
  metrics: { intimacy: 77, favorite: 63 },
  memberMetrics: {
    甲: { intimacy: 71, favorite: 66 },
    旧成员: { intimacy: 39, favorite: 88, legacyDimension: 57 },
  },
  moodTag: '旧记录',
  turnCount: 12,
  eventLogs: [{ id: 'legacy-event' }],
}

const snapshot = captureSessionSnapshot()
writeSessionCache(USER_BONDS_STORAGE_KEY, { bonds: { [character.id]: existing } }, snapshot)

const migrated = getUserBond(character, snapshot)
assert.ok(migrated, '已有本地记录应可读取')
assert.equal(migrated.metrics.intimacy, 77)
assert.equal(migrated.memberMetrics.甲.favorite, 66)
assert.equal(migrated.memberMetrics['旧成员'].legacyDimension, 57, '旧成员及其自定义维度必须保留')
assert.ok(migrated.memberMetrics['旧成员'].marriage !== undefined, '旧成员必须补齐标准维度')
assert.ok(migrated.memberMetrics.乙.favorite !== undefined, '现有成员必须补齐自定义维度')
assert.equal(migrated.turnCount, 12)

const persisted = getAllUserBonds(snapshot)[character.id]
assert.deepEqual(persisted.memberMetrics, migrated.memberMetrics, '迁移后的 memberMetrics 必须写回本地缓存')
assert.deepEqual(persisted.metrics, migrated.metrics, '迁移后的 metrics 必须写回本地缓存')

console.log('user bonds verification: legacy local record migration, member preservation, and cache persistence verified')
