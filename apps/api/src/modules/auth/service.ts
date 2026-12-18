import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { id, now, AppError, requireString } from "@guanwo/shared";
import type { DB } from "../../db.js";
import { one, all, run } from "../../db.js";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const deriveKey = promisify(scrypt);
async function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  const digest = (await deriveKey(password, salt, 64)) as Buffer;
  return `${salt}:${digest.toString("hex")}`;
}
async function verify(password: string, stored: string) {
  const [salt, digest] = stored.split(":");
  if (!salt || !digest) return false;
  const a = (await deriveKey(password, salt, 64)) as Buffer,
    b = Buffer.from(digest, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
export class AuthService {
  constructor(private db: DB) {}
  async register(email: unknown, password: unknown) {
    const e = requireString(email, "邮箱", 255).toLowerCase(),
      p = requireString(password, "密码", 200);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || p.length < 8)
      throw new AppError(
        "VALIDATION",
        "邮箱格式错误或密码少于 8 位",
        400,
        "请使用有效邮箱和至少 8 位密码",
      );
    if (one(this.db, "SELECT id FROM users WHERE email=?", e))
      throw new AppError("CONFLICT", "邮箱已注册", 409, "请登录或使用其他邮箱");
    const user = { id: id(), email: e, createdAt: now() };
    run(
      this.db,
      "INSERT INTO users VALUES(?,?,?,?)",
      user.id,
      e,
      await passwordHash(p),
      user.createdAt,
    );
    return user;
  }
  async login(email: unknown, password: unknown) {
    const e = requireString(email, "邮箱", 255).toLowerCase(),
      p = requireString(password, "密码", 200);
    const u = one<any>(this.db, "SELECT * FROM users WHERE email=?", e);
    if (!u || !(await verify(p, u.password_hash)))
      throw new AppError(
        "UNAUTHORIZED",
        "邮箱或密码错误",
        401,
        "请检查登录信息",
      );
    const token = randomBytes(32).toString("base64url");
    run(
      this.db,
      "INSERT INTO sessions VALUES(?,?,?,?)",
      id(),
      u.id,
      hash(token),
      new Date(Date.now() + 7 * 86400000).toISOString(),
    );
    return {
      token,
      user: { id: u.id, email: u.email, createdAt: u.created_at },
    };
  }
  sessionUser(token: string) {
    const u = one<any>(
      this.db,
      "SELECT u.id,u.email,u.created_at FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?",
      hash(token),
      now(),
    );
    if (!u)
      throw new AppError("UNAUTHORIZED", "无效或过期的会话", 401, "请重新登录");
    return { id: u.id, email: u.email, createdAt: u.created_at };
  }
  logout(token: string) {
    this.sessionUser(token);
    run(this.db, "DELETE FROM sessions WHERE token_hash=?", hash(token));
    return { loggedOut: true };
  }
  userForToken(token: string) {
    const digest = hash(token);
    const u = one<any>(
      this.db,
      `SELECT u.* FROM users u LEFT JOIN sessions s ON s.user_id=u.id LEFT JOIN mcp_tokens m ON m.user_id=u.id WHERE (s.token_hash=? AND s.expires_at>?) OR (m.token_hash=? AND m.revoked_at IS NULL) LIMIT 1`,
      digest,
      now(),
      digest,
    );
    if (!u)
      throw new AppError(
        "UNAUTHORIZED",
        "无效或过期的凭据",
        401,
        "请重新登录或轮换令牌",
      );
    return { id: u.id, email: u.email, createdAt: u.created_at };
  }
  issueToken(userId: string, label: unknown) {
    const name = requireString(label, "令牌名称", 100),
      token = "gw_" + randomBytes(32).toString("base64url"),
      createdAt = now(),
      meta = {
        id: id(),
        userId,
        label: name,
        prefix: token.slice(0, 12),
        createdAt,
        revokedAt: null,
      };
    run(
      this.db,
      "INSERT INTO mcp_tokens VALUES(?,?,?,?,?,?,NULL)",
      meta.id,
      userId,
      name,
      meta.prefix,
      hash(token),
      createdAt,
    );
    return { token, meta };
  }
  listTokens(userId: string) {
    return all<any>(
      this.db,
      "SELECT id,label,prefix,created_at AS createdAt,revoked_at AS revokedAt FROM mcp_tokens WHERE user_id=? ORDER BY created_at DESC",
      userId,
    );
  }
  revokeToken(userId: string, tokenId: string) {
    const r = run(
      this.db,
      "UPDATE mcp_tokens SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL",
      now(),
      tokenId,
      userId,
    );
    if (!r.changes)
      throw new AppError("NOT_FOUND", "令牌不存在", 404, "请刷新令牌列表");
    return { revoked: true };
  }
  rotateToken(userId: string, tokenId: string) {
    const old = one<any>(
      this.db,
      "SELECT * FROM mcp_tokens WHERE id=? AND user_id=? AND revoked_at IS NULL",
      tokenId,
      userId,
    );
    if (!old)
      throw new AppError("NOT_FOUND", "令牌不存在", 404, "请刷新令牌列表");
    this.revokeToken(userId, tokenId);
    return this.issueToken(userId, old.label);
  }
}
