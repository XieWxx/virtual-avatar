// 幂等初始化 c1~c6、HOLO_CARDS(h1~h11)、u_9f2a8c 演示用户、待审示例与管理员
//
// 幂等策略：
// - 内置记录使用 INSERT OR IGNORE / 仅在不存在时写入，不覆盖用户已产生的数据
// - 待审示例投稿与待处理举报仅在对应表为空时写入，保证 /admin 开箱可联调

import { config as defaultConfig, loadConfig } from '../config.js'
import { openDatabase } from './client.js'
import { CHARACTERS, HOLO_CARDS_META, SQUARE_CARDS, DEMO_MCP_TOKEN, DEMO_MCP_TOKEN_MASKED } from './seedData.js'
import { hashPassword, sha256 } from '../middleware/auth.js'
import { assignShortCode } from '../services/shortCode.js'
import { precheckPersona } from '../services/moderation.js'

const DEMO_USER_ID = 'u_9f2a8c'
const ADMIN_USER_ID = 'u_admin_01'
const ADMIN_EMAIL = 'admin@guanwo.local'

function nowIso() {
  return new Date().toISOString()
}

function insertUserIfMissing(db, {
  id, email, passwordHash, nickname, role, isDemo, mcpUserKey, socialLinks, createdAt,
}) {
  const existing = db.get('SELECT id FROM users WHERE id = ?', id)
  if (existing) return false
  db.run(
    `INSERT INTO users (id, email, password_hash, nickname, role, is_demo, mcp_user_key, social_links_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    id,
    email,
    passwordHash,
    nickname,
    role,
    isDemo,
    mcpUserKey,
    JSON.stringify(socialLinks || { xiaohongshu: '', douyin: '', weibo: '' }),
    createdAt,
    createdAt,
  )
  return true
}

/**
 * 执行种子初始化。
 * @param {object} db 服务端 DB 访问层
 * @returns {object} 统计信息
 */
export function seed(db, cfg = defaultConfig) {
  const now = nowIso()
  const stats = {
    users: 0,
    personas: 0,
    shortCodes: 0,
    submissions: 0,
    reports: 0,
    configs: 0,
  }

  db.tx(() => {
    /* ---------- 1. 演示用户 u_9f2a8c ---------- */

    if (insertUserIfMissing(db, {
      id: DEMO_USER_ID,
      email: null,
      passwordHash: null,
      nickname: '旅人',
      role: 'user',
      isDemo: 1,
      mcpUserKey: DEMO_USER_ID,
      createdAt: now,
    })) {
      stats.users += 1
    }

    // 默认 MCP Token（演示明文仅在未轮换前保存，便于开箱体验）
    const demoTokenExists = db.get(
      "SELECT id FROM mcp_tokens WHERE user_id = ? AND token_hash = ?",
      DEMO_USER_ID,
      sha256(DEMO_MCP_TOKEN),
    )
    if (!demoTokenExists) {
      db.run(
        `INSERT INTO mcp_tokens (id, user_id, token_hash, token_prefix, token_last4, token_masked, demo_plaintext, status, created_at, revoked_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, NULL)`,
        'mt_demo_9f2a8c',
        DEMO_USER_ID,
        sha256(DEMO_MCP_TOKEN),
        DEMO_MCP_TOKEN.slice(0, 12),
        DEMO_MCP_TOKEN.slice(-4),
        DEMO_MCP_TOKEN_MASKED,
        DEMO_MCP_TOKEN,
        now,
      )
    }

    // 连接检测状态与时间设置
    if (!db.get('SELECT user_id FROM mcp_connections WHERE user_id = ?', DEMO_USER_ID)) {
      db.run(
        `INSERT INTO mcp_connections (user_id, connected, last_client_name, last_transport, last_session_id, last_persona_id, last_seen_at, updated_at)
         VALUES (?, 0, '', '', '', '', NULL, ?)`,
        DEMO_USER_ID,
        now,
      )
    }
    if (!db.get('SELECT user_id FROM user_time_settings WHERE user_id = ?', DEMO_USER_ID)) {
      db.run(
        'INSERT INTO user_time_settings (user_id, immersive, real_base_ms, fake_base_ms, updated_at) VALUES (?, 1, NULL, NULL, ?)',
        DEMO_USER_ID,
        now,
      )
    }

    /* ---------- 2. 管理员 u_admin_01 ---------- */

    if (insertUserIfMissing(db, {
      id: ADMIN_USER_ID,
      email: ADMIN_EMAIL,
      passwordHash: hashPassword(cfg.adminSeedPassword),
      nickname: '运营管理员',
      role: 'admin',
      isDemo: 0,
      mcpUserKey: ADMIN_USER_ID,
      createdAt: now,
    })) {
      stats.users += 1
    }

    /* ---------- 3. 内置角色 c1~c6 ---------- */

    for (const character of CHARACTERS) {
      const exists = db.get('SELECT id FROM personas WHERE id = ?', character.id)
      if (!exists) {
        const { shortCode, ...profile } = character
        db.run(
          `INSERT INTO personas (
             id, source_type, author_user_id, author_name, name, age, category, play_mode, type_label,
             identity, catchphrase, cover_image, is_custom_cover, grad, audit_status, audit_reason,
             machine_audit_json, profile_json, likes_count, saves_count, uses_count, published_at, updated_at
           ) VALUES (?, 'official', NULL, '官方精选', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'approved', '',
             '{"passed":true,"riskLevel":"low","reasons":[]}', ?, ?, ?, ?, ?, ?)`,
          character.id,
          character.name,
          character.age,
          character.category,
          character.playMode,
          character.typeLabel || '',
          character.identity || '',
          character.catch || '',
          `/holo-pack/assets/characters/${character.id === 'c1' ? 'mochi' : character.id === 'c2' ? 'voxel' : character.id === 'c3' ? 'blaze' : character.id === 'c4' ? 'ripple' : character.id === 'c5' ? 'saturn' : 'helios'}.png`,
          character.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)',
          JSON.stringify(profile),
          character.likes || 0,
          0,
          character.uses || 0,
          now,
          now,
        )
        stats.personas += 1
      }
      if (!db.get('SELECT code FROM short_codes WHERE persona_id = ?', character.id)) {
        assignShortCode(db, character.id)
        stats.shortCodes += 1
      }
    }

    /* ---------- 4. 广场内置卡 h1~h11 ---------- */

    for (const card of SQUARE_CARDS) {
      const exists = db.get('SELECT id FROM personas WHERE id = ?', card.personaId)
      if (!exists) {
        const { personaId, charId, sourceCharacterId, ...rest } = card
        db.run(
          `INSERT INTO personas (
             id, source_type, author_user_id, author_name, name, age, category, play_mode, type_label,
             identity, catchphrase, cover_image, is_custom_cover, grad, audit_status, audit_reason,
             machine_audit_json, profile_json, likes_count, saves_count, uses_count, published_at, updated_at
           ) VALUES (?, 'square_seed', NULL, '官方精选', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'approved', '',
             '{"passed":true,"riskLevel":"low","reasons":[]}', ?, ?, ?, ?, ?, ?)`,
          personaId,
          card.name,
          card.age,
          card.category,
          card.playMode,
          card.trait || '',
          card.identity || '',
          card.quote || '',
          card.coverImage || '',
          card.win || 'linear-gradient(145deg,#6a5cff,#b06bff)',
          JSON.stringify(card.profile),
          card.likes || 0,
          0,
          card.uses || 0,
          now,
          now,
        )
        stats.personas += 1
      }
      if (!db.get('SELECT code FROM short_codes WHERE persona_id = ?', card.personaId)) {
        assignShortCode(db, card.personaId)
        stats.shortCodes += 1
      }
    }

    /* ---------- 5. 后台预置待审投稿（2 条） ---------- */

    const pendingCount = Number(db.scalar(
      "SELECT COUNT(*) AS n FROM personas WHERE audit_status = 'pending_review'",
    ) || 0)

    if (pendingCount === 0) {
      const demoSubmissions = [
        {
          id: 'user_seed_p1',
          name: '江野',
          age: 27,
          category: '强强拉扯',
          playMode: '长期陪伴',
          typeLabel: '宿敌拉扯',
          identity: '律所合伙人 · 见面第一句就针锋相对',
          catch: '“你最好别用这种语气跟我说话。”',
        },
        {
          id: 'user_seed_p2',
          name: '林一',
          age: 25,
          category: '深夜陪聊',
          playMode: '短期剧本',
          typeLabel: '治愈陪伴',
          identity: '深夜电台主播 · 声音很轻',
          catch: '“这么晚还没睡？那我陪你到天亮。”',
        },
      ]

      for (const sub of demoSubmissions) {
        const profile = {
          ...sub,
          id: sub.id,
          grad: 'linear-gradient(145deg,#6a5cff,#b06bff)',
          compiledPrompt: `【角色档案】${sub.name}（${sub.age}岁 · 成年人）｜${sub.identity}`,
          bondSchema: [],
          stickers: [],
          achievements: [],
          positions: [],
          beats: [],
          quotes: [sub.catch],
          rules: [],
        }
        const audit = precheckPersona(profile)
        db.run(
          `INSERT INTO personas (
             id, source_type, author_user_id, author_name, name, age, category, play_mode, type_label,
             identity, catchphrase, cover_image, is_custom_cover, grad, audit_status, audit_reason,
             machine_audit_json, profile_json, likes_count, saves_count, uses_count, published_at, updated_at
           ) VALUES (?, 'user_custom', ?, '系统预置创作者', ?, ?, ?, ?, ?, ?, ?, '', 0, ?, 'pending_review', '',
             ?, ?, 0, 0, 0, ?, ?)`,
          sub.id,
          DEMO_USER_ID,
          sub.name,
          sub.age,
          sub.category,
          sub.playMode,
          sub.typeLabel,
          sub.identity,
          sub.catch,
          'linear-gradient(145deg,#6a5cff,#b06bff)',
          JSON.stringify(audit),
          JSON.stringify(profile),
          now,
          now,
        )
        assignShortCode(db, sub.id)
        stats.shortCodes += 1
        stats.submissions += 1
      }
    }

    /* ---------- 6. 待处理举报（1 条） ---------- */

    const pendingReports = Number(db.scalar("SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'") || 0)
    if (pendingReports === 0) {
      const reportTarget = db.get('SELECT id FROM personas WHERE id = ?', 'user_seed_p1')
      if (reportTarget) {
        db.run(
          `INSERT INTO reports (id, reporter_user_id, persona_id, reason_type, detail, status, admin_note, handled_by, created_at, handled_at)
           VALUES (?, ?, ?, 'other', ?, 'pending', '', NULL, ?, NULL)`,
          'rp_seed_0001',
          DEMO_USER_ID,
          'user_seed_p1',
          '用于核验审核闭环的举报记录：内容看起来没问题，请确认审核流程是否正常完成。',
          now,
        )
        stats.reports += 1
      }
    }

    /* ---------- 公开资产市场示例 ---------- */
    if (!db.get('SELECT id FROM lorebooks WHERE id=?','mkt_lore_seed_1')) {
      db.run('INSERT INTO lorebooks (id,owner_user_id,title,description,visibility,audit_status,author_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)','mkt_lore_seed_1',DEMO_USER_ID,'星港世界书','关于星港的公开设定','public','approved','官方精选',now,now)
      for (const [i,title,content] of [[0,'星港','海边的城市，夜晚灯火通明。'],[1,'观星台','城北的观星台适合欣赏夜空。']]) db.run('INSERT INTO lorebook_entries (id,lorebook_id,title,keywords_json,content,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',`mkt_lore_entry_${i+1}`,'mkt_lore_seed_1',title,JSON.stringify([title]),content,i,now,now)
    }
    if (!db.get('SELECT id FROM rulebooks WHERE id=?','mkt_rule_seed_1')) db.run('INSERT INTO rulebooks (id,owner_user_id,title,description,rules_json,generation_hints_json,visibility,audit_status,author_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)','mkt_rule_seed_1',DEMO_USER_ID,'温柔对话规则','友善、自然地交流',JSON.stringify({rules:[{title:'尊重',content:'尊重对方的想法'}]}),JSON.stringify({tone:'温柔'}),'public','approved','官方精选',now,now)
    if (!db.get('SELECT id FROM stage_templates WHERE id=?','mkt_stage_seed_1')) db.run('INSERT INTO stage_templates (id,owner_user_id,title,worldview,sub_scene,description,content_json,visibility,audit_status,author_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)','mkt_stage_seed_1',DEMO_USER_ID,'星港初遇','现代幻想','海边咖啡馆','在海风中相遇',JSON.stringify({opening:'傍晚的咖啡馆'}),'public','approved','官方精选',now,now)

    /* ---------- 7. app_configs 默认项 ---------- */

    const defaults = [
      ['extra_banned_words', []],
      ['featured_persona_ids', CHARACTERS.map((c) => c.id)],
      ['require_manual_review', true],
    ]
    for (const [key, value] of defaults) {
      if (!db.get('SELECT key FROM app_configs WHERE key = ?', key)) {
        db.run(
          'INSERT INTO app_configs (key, value_json, updated_at) VALUES (?, ?, ?)',
          key,
          JSON.stringify(value),
          now,
        )
        stats.configs += 1
      }
    }
  })

  return stats
}

/** 命令行入口：node server/db/seed.js */
export function runSeedCli(cfg = defaultConfig) {
  const { db, service } = openDatabase(cfg.dbPath)
  try {
    const stats = seed(service, cfg)
    const counts = {
      personas: Number(service.scalar('SELECT COUNT(*) AS n FROM personas') || 0),
      users: Number(service.scalar('SELECT COUNT(*) AS n FROM users') || 0),
      shortCodes: Number(service.scalar('SELECT COUNT(*) AS n FROM short_codes') || 0),
      pendingReviews: Number(service.scalar("SELECT COUNT(*) AS n FROM personas WHERE audit_status = 'pending_review'") || 0),
      pendingReports: Number(service.scalar("SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'") || 0),
    }
    console.log('[db:seed] 数据库路径：', cfg.dbPath)
    console.log('[db:seed] 本次写入：', JSON.stringify(stats))
    console.log('[db:seed] 当前数据：', JSON.stringify(counts))
    console.log('[db:seed] 演示用户 MCP Token：', DEMO_MCP_TOKEN)
    console.log('[db:seed] 管理员账号：', ADMIN_EMAIL)
  } finally {
    service.close()
  }
}

const invokedDirectly = process.argv[1]
  && (import.meta.url === new URL(`file://${process.argv[1]}`).href || process.argv[1].endsWith('seed.js'))
if (invokedDirectly) {
  runSeedCli(loadConfig())
}
