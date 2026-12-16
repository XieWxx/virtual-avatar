// 6 位短码服务（与 src/utils/shortCode.js 同源 FNV-1a 算法 + 数据库唯一碰撞重试）
// seedHash / generateCode / isValidShortCode 逐字提取自前端实现，
// 保证同一角色 id 在前后端得到同一串候选码（字符集排除 0 / O / 1 / I）。

export const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const SHORT_CODE_LENGTH = 6
export const SHORT_COMMAND_PREFIX = '管我一下'
export const SHORT_CODE_SEED_PREFIX = 'guanwo:short-code:v1:'

function seedHash(input) {
  let h = 2166136261
  const str = String(input)
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function generateCode(seed) {
  let h = seedHash(seed)
  let code = ''
  for (let i = 0; i < SHORT_CODE_LENGTH; i += 1) {
    h ^= h << 13
    h >>>= 0
    h ^= h >>> 17
    h ^= h << 5
    h >>>= 0
    code += SHORT_CODE_ALPHABET[h % SHORT_CODE_ALPHABET.length]
  }
  return code
}

export function isValidShortCode(code) {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(String(code || '').toUpperCase())
}

/** 短码候选生成：salt > 0 时按前端同样的加盐规则重算 */
export function generateShortCodeFor(personaId, salt = 0) {
  const seed = salt > 0 ? `${SHORT_CODE_SEED_PREFIX}${personaId}#${salt}` : `${SHORT_CODE_SEED_PREFIX}${personaId}`
  return generateCode(seed)
}

/** 复制给用户的短指令：管我一下 A7K9M2 */
export function getShortCommand(code) {
  return code ? `${SHORT_COMMAND_PREFIX} ${code}` : ''
}

/**
 * 为角色分配唯一 6 位短码并写入 short_codes 表。
 * 同一 personaId 重复调用时复用已有短码（保证幂等）。
 * 与 DB 中已有短码碰撞时按前端同样的加盐规则重算（salt 递增）。
 *
 * @param {object} db 服务端 DB 访问层（需具备 get / run）
 * @param {string} personaId
 * @returns {string} 分配到的短码
 */
export function assignShortCode(db, personaId) {
  const existing = db.get('SELECT code FROM short_codes WHERE persona_id = ?', personaId)
  if (existing) return existing.code

  for (let salt = 0; salt < 1000; salt += 1) {
    const candidate = generateShortCodeFor(personaId, salt)
    const taken = db.get('SELECT code FROM short_codes WHERE code = ?', candidate)
    if (taken) continue
    db.run(
      'INSERT INTO short_codes (code, persona_id, created_at) VALUES (?, ?, ?)',
      candidate,
      personaId,
      new Date().toISOString(),
    )
    return candidate
  }
  throw new Error(`无法为角色 ${personaId} 分配唯一短码`)
}
