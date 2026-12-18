PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;

-- 1. 用户表（含演示用户 u_9f2a8c 与轻量账号、社媒署名）
CREATE TABLE IF NOT EXISTS users (
  id                TEXT PRIMARY KEY,                          -- 如 'u_9f2a8c' 或 'u_' + hex
  email             TEXT UNIQUE,                               -- 可为空仅限极简演示态，注册账号必填小写去空
  password_hash     TEXT,                                      -- 格式 'scrypt$<saltHex>$<hashHex>'
  nickname          TEXT NOT NULL DEFAULT '旅人',
  role              TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_demo           INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
  mcp_user_key      TEXT NOT NULL UNIQUE,                      -- URL 路径中的 :userKey，默认 'u_9f2a8c'
  social_links_json TEXT NOT NULL DEFAULT '{"xiaohongshu":"","douyin":"","weibo":""}',
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- 2. 邮箱验证码表（注册 / 登录 / 找回密码）
CREATE TABLE IF NOT EXISTS email_verifications (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  purpose       TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'reset_password')),
  code_hash     TEXT NOT NULL,                                 -- SHA-256(email + ':' + purpose + ':' + code)
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    TEXT NOT NULL,
  consumed_at   TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_verif_lookup
  ON email_verifications (email, purpose, created_at DESC);

-- 3. 登录会话表
CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash    TEXT PRIMARY KEY,                              -- SHA-256(rawSessionToken)
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent    TEXT NOT NULL DEFAULT '',
  expires_at    TEXT NOT NULL,
  revoked_at    TEXT,
  created_at    TEXT NOT NULL,
  last_used_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions (user_id, expires_at);

-- 4. 个人 MCP Bearer Token 表（支持轮换、脱敏展示与哈希校验）
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,                        -- SHA-256(rawBearerToken)
  token_prefix    TEXT NOT NULL,                               -- 如 'gw_live_9f2a'
  token_last4     TEXT NOT NULL,                               -- 如 '8c41'
  token_masked    TEXT NOT NULL,                               -- 如 'gw_live_9f2a••••••8c41'
  demo_plaintext  TEXT,                                        -- 仅演示默认用户 u_9f2a8c 在未轮换前保存开箱体验用明文，轮换后置 NULL
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at      TEXT NOT NULL,
  revoked_at      TEXT,
  last_used_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user_active
  ON mcp_tokens (user_id, status);

-- 5. 真实 MCP 接入检测状态表
CREATE TABLE IF NOT EXISTS mcp_connections (
  user_id          TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  connected        INTEGER NOT NULL DEFAULT 0 CHECK (connected IN (0, 1)),
  last_client_name TEXT NOT NULL DEFAULT '',
  last_transport   TEXT NOT NULL DEFAULT '',                   -- 'streamable_http' | 'sse'
  last_session_id  TEXT NOT NULL DEFAULT '',
  last_persona_id  TEXT NOT NULL DEFAULT '',
  last_seen_at     TEXT,
  updated_at       TEXT NOT NULL
);

-- 6. Streamable HTTP MCP 会话表
CREATE TABLE IF NOT EXISTS mcp_sessions (
  session_id       TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_name      TEXT NOT NULL DEFAULT '',
  client_version   TEXT NOT NULL DEFAULT '',
  protocol_version TEXT NOT NULL DEFAULT '2025-03-26',
  initialized      INTEGER NOT NULL DEFAULT 0 CHECK (initialized IN (0, 1)),
  expires_at       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  last_seen_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_sessions_user ON mcp_sessions (user_id, expires_at);

-- 7. 角色人设表（官方 c1~c6 + 广场种子 h1~h11 + 用户工坊共创）
CREATE TABLE IF NOT EXISTS personas (
  id                TEXT PRIMARY KEY,                          -- 'c1'..'c6', 'h1'..'h11', 'user_...'
  source_type       TEXT NOT NULL CHECK (source_type IN ('official', 'square_seed', 'user_custom')),
  author_user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  author_name       TEXT NOT NULL DEFAULT '官方精选',
  name              TEXT NOT NULL,
  age               INTEGER NOT NULL CHECK (age >= 24 AND age <= 120),
  category          TEXT NOT NULL,
  play_mode         TEXT NOT NULL CHECK (play_mode IN ('长期陪伴', '短期剧本')),
  type_label        TEXT NOT NULL DEFAULT '',
  identity          TEXT NOT NULL DEFAULT '',
  catchphrase       TEXT NOT NULL DEFAULT '',
  cover_image       TEXT NOT NULL DEFAULT '',
  is_custom_cover   INTEGER NOT NULL DEFAULT 0 CHECK (is_custom_cover IN (0, 1)),
  grad              TEXT NOT NULL DEFAULT 'linear-gradient(145deg,#6a5cff,#b06bff)',
  visibility        TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
  audit_status      TEXT NOT NULL DEFAULT 'approved'
                    CHECK (audit_status IN ('pending_review', 'approved', 'rejected', 'takedown')),
  audit_reason      TEXT NOT NULL DEFAULT '',
  machine_audit_json TEXT NOT NULL DEFAULT '{"passed":true,"riskLevel":"low","reasons":[]}',
  profile_json      TEXT NOT NULL,                             -- 完整角色 JSON（含 positions/beats/emotions/socialCircle/bondMetrics/achievements/stickers 等；严禁含他人私人记忆）
  likes_count       INTEGER NOT NULL DEFAULT 0,
  saves_count       INTEGER NOT NULL DEFAULT 0,
  uses_count        INTEGER NOT NULL DEFAULT 0,
  published_at      TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_personas_feed
  ON personas (audit_status, source_type, category, play_mode, uses_count DESC, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_personas_author
  ON personas (author_user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_personas_visibility_feed ON personas (visibility, audit_status, published_at DESC);

-- 8. 6 位短码唯一映射表（严格排除 0/O/1/I）
CREATE TABLE IF NOT EXISTS short_codes (
  code         TEXT PRIMARY KEY CHECK (length(code) = 6 AND code NOT GLOB '*[01OI]*'),
  persona_id   TEXT NOT NULL UNIQUE REFERENCES personas(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL
);

-- 9. 广场点赞与收藏关系表（防重复刷赞）
CREATE TABLE IF NOT EXISTS persona_reactions (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id    TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  reaction_type TEXT NOT NULL CHECK (reaction_type IN ('like', 'save')),
  created_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, persona_id, reaction_type)
);

-- 10. User × Persona 羁绊档案主表
CREATE TABLE IF NOT EXISTS user_bonds (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id         TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  metrics_json       TEXT NOT NULL,                            -- { intimacy: 65, ... }，各项钳制 [0, 100]
  member_metrics_json TEXT NOT NULL DEFAULT '{}',              -- 群像分成员数值 { "沈砚": {...}, ... }
  mood_tag           TEXT NOT NULL DEFAULT '已对齐开场状态',
  turn_count         INTEGER NOT NULL DEFAULT 0,
  memories_seeded    INTEGER NOT NULL DEFAULT 0 CHECK (memories_seeded IN (0, 1)), -- 记录是否已完成首次 seed 记忆灌入（全删后不再重灌）
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (user_id, persona_id)
);
CREATE INDEX IF NOT EXISTS idx_user_bonds_user ON user_bonds (user_id, updated_at DESC);

-- 11. 羁绊静默演化日志表（每次仅保留最新 16 条展示，数据库保留完整或裁剪最近 50 条）
CREATE TABLE IF NOT EXISTS bond_event_logs (
  id            TEXT PRIMARY KEY,
  bond_id       TEXT NOT NULL REFERENCES user_bonds(id) ON DELETE CASCADE,
  member_name   TEXT NOT NULL DEFAULT '',
  deltas_json   TEXT NOT NULL,                                 -- { intimacy: 3, trust: 2 }
  note          TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'MCP',                   -- 'MCP' | '站内试聊 · 静默MCP' | '重置'
  display_time  TEXT NOT NULL,                                 -- HH:mm
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bond_logs_bond ON bond_event_logs (bond_id, created_at DESC);

-- 12. 私人记忆本表（绝不进入公开广场/详情/短码接口）
CREATE TABLE IF NOT EXISTS private_memories (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id    TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  member_name   TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL CHECK (length(content) >= 1 AND length(content) <= 200),
  source        TEXT NOT NULL CHECK (source IN ('seed', 'user', 'mcp')),
  layer         TEXT NOT NULL DEFAULT 'core',
  category      TEXT NOT NULL DEFAULT 'general',
  fields_json   TEXT NOT NULL DEFAULT '{}',
  keywords_json TEXT NOT NULL DEFAULT '[]',
  expires_at    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_private_memories_owner
  ON private_memories (user_id, persona_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_personas (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, call_name TEXT NOT NULL DEFAULT '', gender TEXT NOT NULL DEFAULT '', pronouns TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', relationship_preferences_json TEXT NOT NULL DEFAULT '[]', is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_personas_one_default ON user_personas(user_id) WHERE is_default = 1 AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS lorebooks (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')), version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, audit_status TEXT NOT NULL DEFAULT 'approved' CHECK (audit_status IN ('pending_review', 'approved', 'rejected', 'takedown')), audit_reason TEXT NOT NULL DEFAULT '', author_name TEXT NOT NULL DEFAULT '', source_asset_id TEXT DEFAULT NULL, source_author_name TEXT NOT NULL DEFAULT '', clones_count INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_lorebooks_market ON lorebooks (visibility, audit_status, deleted_at, clones_count DESC);
CREATE TABLE IF NOT EXISTS lorebook_entries (id TEXT PRIMARY KEY, lorebook_id TEXT NOT NULL REFERENCES lorebooks(id) ON DELETE CASCADE, title TEXT NOT NULL, keywords_json TEXT NOT NULL DEFAULT '[]', content TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)), priority INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, trigger_condition_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS persona_lorebooks (persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE, lorebook_id TEXT NOT NULL REFERENCES lorebooks(id) ON DELETE CASCADE, owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY (persona_id, lorebook_id));
CREATE TABLE IF NOT EXISTS stage_templates (id TEXT PRIMARY KEY, owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, worldview TEXT NOT NULL DEFAULT '', sub_scene TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', content_json TEXT NOT NULL DEFAULT '{}', visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, audit_status TEXT NOT NULL DEFAULT 'approved' CHECK (audit_status IN ('pending_review', 'approved', 'rejected', 'takedown')), audit_reason TEXT NOT NULL DEFAULT '', author_name TEXT NOT NULL DEFAULT '', source_asset_id TEXT DEFAULT NULL, source_author_name TEXT NOT NULL DEFAULT '', clones_count INTEGER NOT NULL DEFAULT 0, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS idx_stage_templates_market ON stage_templates (visibility, audit_status, deleted_at, clones_count DESC);
CREATE TABLE IF NOT EXISTS rulebooks (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', rules_json TEXT NOT NULL DEFAULT '{}', generation_hints_json TEXT NOT NULL DEFAULT '{}', visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')), version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, audit_status TEXT NOT NULL DEFAULT 'approved' CHECK (audit_status IN ('pending_review', 'approved', 'rejected', 'takedown')), audit_reason TEXT NOT NULL DEFAULT '', author_name TEXT NOT NULL DEFAULT '', source_asset_id TEXT DEFAULT NULL, source_author_name TEXT NOT NULL DEFAULT '', clones_count INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_rulebooks_market ON rulebooks (visibility, audit_status, deleted_at, clones_count DESC);
CREATE TABLE IF NOT EXISTS persona_rulebooks (persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE, rulebook_id TEXT NOT NULL REFERENCES rulebooks(id) ON DELETE CASCADE, owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY (persona_id, rulebook_id));
CREATE TABLE IF NOT EXISTS asset_snapshots (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE, version INTEGER NOT NULL, source TEXT NOT NULL CHECK (source IN ('generate', 'publish', 'export', 'rollback')), label TEXT NOT NULL DEFAULT '', snapshot_json TEXT NOT NULL, checksum TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, UNIQUE (persona_id, version));

-- 13. 成就定格馆解锁表（仅 MCP unlock_achievement 工具写入）
CREATE TABLE IF NOT EXISTS user_achievements (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id     TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL,
  client_name    TEXT NOT NULL,
  quote          TEXT NOT NULL,
  monologue      TEXT NOT NULL DEFAULT '',
  unlocked_at    TEXT NOT NULL,
  UNIQUE (user_id, achievement_id)
);
CREATE INDEX IF NOT EXISTS idx_user_ach_owner ON user_achievements (user_id, unlocked_at DESC);

-- 14. 世界时钟个人设置表
CREATE TABLE IF NOT EXISTS user_time_settings (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  immersive     INTEGER NOT NULL DEFAULT 1 CHECK (immersive IN (0, 1)),
  real_base_ms  INTEGER,
  fake_base_ms  INTEGER,
  updated_at    TEXT NOT NULL
);

-- 15. 离线未读 Inbox 消息表
CREATE TABLE IF NOT EXISTS unread_inbox (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id    TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  content       TEXT NOT NULL CHECK (length(content) >= 1 AND length(content) <= 2000),
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unread_inbox_owner
  ON unread_inbox (user_id, persona_id, created_at_ms ASC);

-- 16. 自动主线剧集进度表
CREATE TABLE IF NOT EXISTS auto_story_states (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id    TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  enabled       INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  act_index     INTEGER NOT NULL DEFAULT 0,
  turns_in_act  INTEGER NOT NULL DEFAULT 0,
  total_turns   INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, persona_id)
);

-- 17. 举报工单表
CREATE TABLE IF NOT EXISTS reports (
  id               TEXT PRIMARY KEY,
  reporter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  persona_id       TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  reason_type      TEXT NOT NULL CHECK (reason_type IN ('underage', 'nsfw', 'ooc_abuse', 'traffic_diversion', 'other')),
  detail           TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved_keep', 'resolved_takedown')),
  admin_note       TEXT NOT NULL DEFAULT '',
  handled_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL,
  handled_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status, created_at DESC);

-- 18. 运营配置与审计日志表
CREATE TABLE IF NOT EXISTS app_configs (
  key           TEXT PRIMARY KEY,
  value_json    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id            TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL,
  action        TEXT NOT NULL,                                 -- 'approve_persona' | 'reject_persona' | 'takedown_report' | 'update_config'
  target_type   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  detail_json   TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

-- 用户收藏夹
CREATE TABLE IF NOT EXISTS user_collections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  description TEXT NOT NULL DEFAULT '',
  mood_tag TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_collections_owner ON user_collections (user_id, created_at);
CREATE TABLE IF NOT EXISTS user_collection_items (
  collection_id TEXT NOT NULL REFERENCES user_collections(id) ON DELETE CASCADE,
  persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, persona_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_items_persona ON user_collection_items (persona_id);

CREATE TABLE IF NOT EXISTS persona_tag_suggestions (id TEXT PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE, tag TEXT NOT NULL CHECK (length(tag) BETWEEN 1 AND 24), is_catalog INTEGER NOT NULL DEFAULT 0 CHECK (is_catalog IN (0, 1)), suggested_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')), votes_count INTEGER NOT NULL DEFAULT 0, review_note TEXT NOT NULL DEFAULT '', reviewed_by TEXT DEFAULT NULL, reviewed_at TEXT DEFAULT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (persona_id, tag));
CREATE INDEX IF NOT EXISTS idx_tag_suggestions_persona ON persona_tag_suggestions (persona_id, status, votes_count DESC);
CREATE INDEX IF NOT EXISTS idx_tag_suggestions_status ON persona_tag_suggestions (status, created_at DESC);
CREATE TABLE IF NOT EXISTS persona_tag_suggestion_votes (suggestion_id TEXT NOT NULL REFERENCES persona_tag_suggestions(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL, PRIMARY KEY (suggestion_id, user_id));
CREATE TABLE IF NOT EXISTS persona_use_events (id TEXT PRIMARY KEY, persona_id TEXT NOT NULL REFERENCES personas(id) ON DELETE CASCADE, user_id TEXT DEFAULT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_persona_use_events_time ON persona_use_events (created_at DESC, persona_id);
CREATE INDEX IF NOT EXISTS idx_persona_use_events_persona ON persona_use_events (persona_id, created_at DESC);
