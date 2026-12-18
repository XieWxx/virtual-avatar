import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../server/index.js'
import { loadConfig } from '../server/config.js'
import { seed } from '../server/db/seed.js'

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.p2-verify-'))
const cfg = loadConfig({ dbPath: path.join(dir, 'db.sqlite'), uploadsDir: path.join(dir, 'uploads'),
  port: 0, host: '127.0.0.1', logRequests: false, allowDemoFallback: true,
  turnstileVerifier: async () => true })
const app = createApp({ config: cfg })
seed(app.db, cfg)
const db = app.db
const now = new Date().toISOString()
const old = new Date(Date.now() - 10 * 86400_000).toISOString()

function persona(id, owner, visibility = 'public', audit = 'approved') {
  db.run(`INSERT INTO personas (id, source_type, author_user_id, author_name, name, age, category, play_mode,
    visibility, audit_status, profile_json, published_at, updated_at) VALUES (?, 'user_custom', ?, '作者', ?, 30, '都市', '长期陪伴', ?, ?, ?, ?, ?)`,
    id, owner, id, visibility, audit, JSON.stringify({ tags: ['测试'], private_memories: 'secret', social_links: 'secret', email: 'secret' }), now, now)
}
async function request(base, method, route, token, body) {
  const response = await fetch(base + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: response.status, data: await response.json() }
}

try {
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${app.server.address().port}`
  const register = async name => {
    const result = await request(base, 'POST', '/api/auth/register', null,
      { email: `${name}@test.local`, password: 'VerifyPass!2026', nickname: name, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' })
    assert.equal(result.status, 201, JSON.stringify(result.data))
    return result.data
  }
  const a = await register('p2a')
  const b = await register('p2b')
  const userA = db.get('SELECT id FROM users WHERE email = ?', 'p2a@test.local').id
  const userB = db.get('SELECT id FROM users WHERE email = ?', 'p2b@test.local').id
  persona('p2_recent', userA)
  persona('p2_old', userB)
  for (const [id, visibility, audit] of [
    ['p2_private', 'private', 'approved'], ['p2_unlisted', 'unlisted', 'approved'],
    ['p2_pending', 'public', 'pending_review'], ['p2_rejected', 'public', 'rejected'],
    ['p2_takedown', 'public', 'takedown'],
  ]) persona(id, userB, visibility, audit)
  const event = (id, at) => db.run('INSERT INTO persona_use_events (id, persona_id, user_id, created_at) VALUES (?, ?, ?, ?)',
    `event_${id}_${Math.random()}`, id, userB, at)
  for (let i = 0; i < 3; i++) event('p2_old', old)
  event('p2_recent', now)
  db.run('UPDATE personas SET uses_count = 3 WHERE id = ?', 'p2_old')
  db.run('UPDATE personas SET uses_count = 1 WHERE id = ?', 'p2_recent')
  const before = db.get('SELECT COUNT(*) AS n FROM persona_use_events WHERE persona_id = ?', 'p2_recent').n
  const reaction = await request(base, 'POST', '/api/personas/p2_recent/react', null, { action: 'use' })
  assert.equal(reaction.status, 200, JSON.stringify(reaction.data))
  assert.equal(db.get('SELECT COUNT(*) AS n FROM persona_use_events WHERE persona_id = ?', 'p2_recent').n, before + 1)
  assert.equal(db.get('SELECT uses_count FROM personas WHERE id = ?', 'p2_recent').uses_count, 2)
  const seven = await request(base, 'GET', '/api/rankings?window=7d&sort=uses&limit=50')
  const thirty = await request(base, 'GET', '/api/rankings?window=30d&sort=uses&limit=50')
  assert.equal(seven.status, 200, JSON.stringify(seven.data))
  assert.equal(thirty.status, 200, JSON.stringify(thirty.data))
  const sevenItems = seven.data.items
  const thirtyItems = thirty.data.items
  assert.ok(sevenItems.find(item => item.id === 'p2_recent').windowUses === 2)
  assert.ok(sevenItems.find(item => item.id === 'p2_old').windowUses === 0)
  assert.ok(thirtyItems.find(item => item.id === 'p2_old').windowUses === 3)
  assert.ok(sevenItems.findIndex(item => item.id === 'p2_recent') < sevenItems.findIndex(item => item.id === 'p2_old'))
  assert.ok(thirtyItems.findIndex(item => item.id === 'p2_old') < thirtyItems.findIndex(item => item.id === 'p2_recent'))
  for (const id of ['p2_private', 'p2_unlisted', 'p2_pending', 'p2_rejected', 'p2_takedown'])
    assert.ok(!sevenItems.some(item => item.id === id))
  for (const item of sevenItems) for (const key of ['private_memories', 'social_links', 'email', 'profile_json'])
    assert.ok(!Object.hasOwn(item, key), `${key} leaked`)
  assert.equal((await request(base, 'GET', '/api/rankings?window=bad')).status, 400)
  assert.equal((await request(base, 'GET', '/api/rankings?sort=bad')).status, 400)
  assert.equal((await request(base, 'GET', '/api/creator/analytics')).status, 401)
  db.run(`INSERT INTO lorebooks (id, owner_user_id, title, created_at, updated_at, clones_count) VALUES (?, ?, ?, ?, ?, ?)`, 'p2_asset_a', userA, '资产 A', now, now, 4)
  db.run(`INSERT INTO lorebooks (id, owner_user_id, title, created_at, updated_at, clones_count) VALUES (?, ?, ?, ?, ?, ?)`, 'p2_asset_b', userB, '资产 B', now, now, 9)
  const tokenA = a.token || a.sessionToken || a.accessToken || a.data?.token
  assert.ok(tokenA, JSON.stringify(a))
  const analytics = await request(base, 'GET', '/api/creator/analytics', tokenA)
  assert.equal(analytics.status, 200, JSON.stringify(analytics.data))
  assert.deepEqual(analytics.data.items.map(item => item.id), ['p2_recent'])
  assert.deepEqual(analytics.data.assets.map(item => item.id), ['p2_asset_a'])
  assert.equal(analytics.data.summary.totalAssetClones, 4)
  console.log('P2 rankings verification passed')
} finally {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
