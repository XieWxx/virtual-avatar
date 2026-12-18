import { errors } from '../router.js'
import { randomId } from '../middleware/auth.js'

function collectionOf(db, id, userId) {
  const row = db.get('SELECT * FROM user_collections WHERE id = ? AND user_id = ?', id, userId)
  if (!row) throw errors.notFound('收藏夹不存在')
  return row
}
function output(db, row) {
  const items = db.all('SELECT persona_id FROM user_collection_items WHERE collection_id = ? ORDER BY created_at', row.id)
  return { id: row.id, name: row.name, description: row.description, moodTag: row.mood_tag, isDefault: Boolean(row.is_default), itemCount: items.length, personaIds: items.map(item => item.persona_id), createdAt: row.created_at, updatedAt: row.updated_at }
}
function fields(body, existing = {}) {
  const name = body.name === undefined ? existing.name : body.name
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 24) throw errors.validation('name 必须为 1-24 字')
  const description = body.description === undefined ? (existing.description || '') : body.description
  const moodTag = body.moodTag === undefined ? (existing.mood_tag || '') : body.moodTag
  if (typeof description !== 'string' || description.length > 500 || typeof moodTag !== 'string' || moodTag.length > 24) throw errors.validation('收藏夹字段无效')
  return { name: name.trim(), description, moodTag }
}
export function registerCollectionRoutes(router) {
  router.get('/api/collections', ctx => {
    const user = ctx.resolveUser()
    const collections = ctx.db.all('SELECT * FROM user_collections WHERE user_id = ? ORDER BY created_at', user.userId).map(row => output(ctx.db, row))
    return { collections, items: collections }
  })
  router.post('/api/collections', ctx => {
    const user = ctx.resolveUser()
    const value = fields(ctx.body)
    if (ctx.db.scalar('SELECT COUNT(*) FROM user_collections WHERE user_id = ?', user.userId) >= 20) throw errors.validation('收藏夹最多 20 个')
    const id = randomId('col_'), now = new Date().toISOString()
    ctx.db.run('INSERT INTO user_collections (id,user_id,name,description,mood_tag,created_at,updated_at) VALUES (?,?,?,?,?,?,?)', id,user.userId,value.name,value.description,value.moodTag,now,now)
    return { _status: 201, collection: output(ctx.db, collectionOf(ctx.db,id,user.userId)) }
  })
  router.patch('/api/collections/:id', ctx => {
    const user = ctx.resolveUser(), row = collectionOf(ctx.db,ctx.params.id,user.userId), value = fields(ctx.body,row)
    ctx.db.run('UPDATE user_collections SET name=?,description=?,mood_tag=?,updated_at=? WHERE id=?',value.name,value.description,value.moodTag,new Date().toISOString(),row.id)
    return { collection: output(ctx.db, collectionOf(ctx.db,row.id,user.userId)) }
  })
  router.delete('/api/collections/:id', ctx => {
    const user = ctx.resolveUser(), row = collectionOf(ctx.db,ctx.params.id,user.userId)
    ctx.db.run('DELETE FROM user_collections WHERE id=?',row.id)
    return {}
  })
  router.put('/api/collections/:id/items', ctx => {
    const user = ctx.resolveUser(), row = collectionOf(ctx.db,ctx.params.id,user.userId)
    const personaId = ctx.body.personaId, note = ctx.body.note === undefined ? '' : ctx.body.note
    if (typeof personaId !== 'string' || !personaId || typeof note !== 'string' || note.length > 500) throw errors.validation('收藏项字段无效')
    const persona = ctx.db.get('SELECT * FROM personas WHERE id=?',personaId)
    if (!persona || ((persona.audit_status !== 'approved' || persona.visibility === 'private') && persona.author_user_id !== user.userId && user.role !== 'admin')) throw errors.notFound('角色不存在')
    const now = new Date().toISOString()
    ctx.db.tx(db => {
      db.run('INSERT INTO user_collection_items (collection_id,persona_id,note,created_at) VALUES (?,?,?,?) ON CONFLICT(collection_id,persona_id) DO UPDATE SET note=excluded.note',row.id,personaId,note,now)
      const saved = db.run("INSERT OR IGNORE INTO persona_reactions (user_id,persona_id,reaction_type,created_at) VALUES (?,?,'save',?)",user.userId,personaId,now)
      if (saved.changes) db.run('UPDATE personas SET saves_count=saves_count+1,updated_at=? WHERE id=?',now,personaId)
      db.run('UPDATE user_collections SET updated_at=? WHERE id=?',now,row.id)
    })
    return { collection: output(ctx.db,collectionOf(ctx.db,row.id,user.userId)) }
  })
  router.delete('/api/collections/:id/items/:personaId', ctx => {
    const user = ctx.resolveUser(), row = collectionOf(ctx.db,ctx.params.id,user.userId), personaId = ctx.params.personaId
    const now = new Date().toISOString()
    ctx.db.tx(db => {
      db.run('DELETE FROM user_collection_items WHERE collection_id=? AND persona_id=?',row.id,personaId)
      if (ctx.query.removeSave === '1' && !db.scalar('SELECT 1 FROM user_collection_items i JOIN user_collections c ON c.id=i.collection_id WHERE c.user_id=? AND i.persona_id=? LIMIT 1',user.userId,personaId)) {
        const removed = db.run("DELETE FROM persona_reactions WHERE user_id=? AND persona_id=? AND reaction_type='save'",user.userId,personaId)
        if (removed.changes) db.run('UPDATE personas SET saves_count=MAX(0,saves_count-1),updated_at=? WHERE id=?',now,personaId)
      }
      db.run('UPDATE user_collections SET updated_at=? WHERE id=?',now,row.id)
    })
    return { collection: output(ctx.db,collectionOf(ctx.db,row.id,user.userId)) }
  })
}
