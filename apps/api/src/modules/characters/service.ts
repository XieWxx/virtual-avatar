import { id, now, AppError, requireString } from "@guanwo/shared";
import { validateTemplate } from "@guanwo/domain";
import type { CharacterTemplate } from "@guanwo/domain";
import { companionTemplate } from "@guanwo/rules";
import type { DB } from "../../db.js";
import { one, all, run } from "../../db.js";
export class CharacterService {
  constructor(private db: DB) {}
  preset() {
    return companionTemplate();
  }
  create(userId: string, input: any = {}) {
    const base = companionTemplate();
    const at = now();
    const t: CharacterTemplate = {
      ...base,
      ...input,
      id: id(),
      ownerId: userId,
      status: "draft",
      version: 1,
      createdAt: at,
      updatedAt: at,
    };
    validateTemplate(t);
    run(
      this.db,
      "INSERT INTO characters VALUES(?,?,?,?,?,?,?)",
      t.id,
      userId,
      t.status,
      t.version,
      JSON.stringify(t),
      at,
      at,
    );
    return t;
  }
  update(userId: string, charId: string, input: any) {
    const old = this.get(userId, charId);
    if (old.ownerId !== userId)
      throw new AppError(
        "FORBIDDEN",
        "只有创作者可修改角色",
        403,
        "请使用角色所有者账号",
      );
    if (old.status === "published")
      throw new AppError(
        "CONFLICT",
        "已发布角色不可直接修改",
        409,
        "请创建新版本草稿",
      );
    const allowed = [
      "name",
      "description",
      "world",
      "scenario",
      "persona",
      "attributes",
      "rules",
      "achievements",
    ];
    const patch = Object.fromEntries(
      Object.entries(input ?? {}).filter(([k]) => allowed.includes(k)),
    );
    const t = { ...old, ...patch, version: old.version + 1, updatedAt: now() };
    validateTemplate(t);
    run(
      this.db,
      "UPDATE characters SET version=?,payload=?,updated_at=? WHERE id=? AND owner_id=?",
      t.version,
      JSON.stringify(t),
      t.updatedAt,
      charId,
      userId,
    );
    return t;
  }
  publish(userId: string, charId: string) {
    const t = this.get(userId, charId);
    if (t.ownerId !== userId)
      throw new AppError(
        "FORBIDDEN",
        "只有创作者可发布角色",
        403,
        "请使用角色所有者账号",
      );
    validateTemplate(t);
    t.status = "published";
    t.version++;
    t.updatedAt = now();
    run(
      this.db,
      "UPDATE characters SET status=?,version=?,payload=?,updated_at=? WHERE id=? AND owner_id=?",
      t.status,
      t.version,
      JSON.stringify(t),
      t.updatedAt,
      charId,
      userId,
    );
    return t;
  }
  get(userId: string, charId: string): CharacterTemplate {
    const row = one<any>(
      this.db,
      "SELECT payload FROM characters WHERE id=? AND (owner_id=? OR status=?)",
      charId,
      userId,
      "published",
    );
    if (!row)
      throw new AppError(
        "NOT_FOUND",
        "角色不存在或无权访问",
        404,
        "请检查角色 ID 或发布状态",
      );
    return JSON.parse(row.payload);
  }
  list(userId: string) {
    return all<any>(
      this.db,
      "SELECT payload FROM characters WHERE owner_id=? OR status=? ORDER BY updated_at DESC LIMIT 100",
      userId,
      "published",
    ).map((r) => JSON.parse(r.payload));
  }
}
