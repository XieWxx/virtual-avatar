// 成就图鉴只读合并查询
//
// 安全红线：只提供 GET 读取接口，绝不提供任何手工解锁的 REST 路由。
// 解锁只能由鉴权后的 MCP 工具 unlock_achievement 写入。

import { loadCharacter } from './bonds.js'

export function registerAchievementRoutes(router) {
  router.get('/api/achievements', async (ctx) => {
    const user = ctx.resolveUser()

    const personas = ctx.db.all(
      "SELECT * FROM personas WHERE audit_status = 'approved' ORDER BY source_type, id",
    )

    const seen = new Set()
    const items = []

    for (const row of personas) {
      const character = loadCharacter(ctx.db, row.id)
      const list = Array.isArray(character?.achievements) ? character.achievements : []
      for (const ach of list) {
        if (!ach || !ach.id || seen.has(ach.id)) continue
        seen.add(ach.id)
        items.push({
          ...ach,
          charId: row.id,
          charName: row.name,
          charGrad: row.grad,
          charCover: row.cover_image,
          isCustomChar: row.source_type === 'user_custom',
          playMode: row.play_mode,
          scale: character?.scale || '',
          unlocked: false,
        })
      }
    }

    // 合并当前用户的解锁记录（仅本人）
    const unlockedRows = ctx.db.all(
      'SELECT * FROM user_achievements WHERE user_id = ? ORDER BY unlocked_at DESC',
      user.userId,
    )
    const byId = new Map(items.map((item) => [item.id, item]))
    for (const row of unlockedRows) {
      const target = byId.get(row.achievement_id)
      if (!target) continue
      target.unlocked = true
      target.unlockedAt = row.unlocked_at
      target.client = row.client_name
      target.quote = row.quote || target.quote
      target.monologue = row.monologue || target.monologue
      target.personaId = row.persona_id
    }

    const unlocked = items.filter((i) => i.unlocked).length
    return {
      items,
      stats: { total: items.length, unlocked, locked: items.length - unlocked },
    }
  })
}
