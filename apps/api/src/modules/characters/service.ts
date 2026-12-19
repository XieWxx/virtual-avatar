import { id, now, AppError, requireString } from "@guanwo/shared";
import { validateTemplate } from "@guanwo/domain";
import type { CharacterTemplate, PublicCharacterCard, PublicCharacterPage, PublicCharacterDetail, FavoriteCharacterPage } from "@guanwo/domain";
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
  publicList(rawQuery: unknown, rawOffset: unknown): PublicCharacterPage {
    if (rawQuery !== undefined && (typeof rawQuery !== "string" || rawQuery.length > 100))
      throw new AppError("VALIDATION", "搜索词过长", 400, "请使用不超过 100 个字符搜索");
    const offset = rawOffset === undefined ? 0 : Number(rawOffset);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000)
      throw new AppError("VALIDATION", "分页位置无效", 400, "请重新加载列表");
    const query = (rawQuery ?? "").toString().trim();
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = all<{ payload: string }>(
      this.db,
      `SELECT payload FROM characters WHERE status='published'
       AND (?='' OR json_extract(payload,'$.name') LIKE ? ESCAPE '\\'
         OR json_extract(payload,'$.description') LIKE ? ESCAPE '\\'
         OR json_extract(payload,'$.world.name') LIKE ? ESCAPE '\\'
         OR json_extract(payload,'$.scenario.name') LIKE ? ESCAPE '\\')
       ORDER BY updated_at DESC,id DESC LIMIT 25 OFFSET ?`,
      query, pattern, pattern, pattern, pattern, offset,
    );
    const items: PublicCharacterCard[] = rows.slice(0, 24).map((row) =>
      this.publicCard(JSON.parse(row.payload) as CharacterTemplate),
    );
    return { items, nextOffset: rows.length > 24 ? offset + 24 : null };
  }
  private publicCard(character: CharacterTemplate): PublicCharacterCard {
    return {
      id: character.id,
      name: character.name,
      description: character.description,
      worldName: character.world.name,
      scenarioName: character.scenario.name,
      sampleLine: character.persona?.sampleLine,
    };
  }
  publicDetail(charId: string): PublicCharacterDetail {
    const row = one<{payload:string}>(this.db, "SELECT payload FROM characters WHERE id=? AND status='published'", charId);
    if (!row) throw new AppError("NOT_FOUND", "角色不存在或尚未发布", 404, "请返回发现页选择公开角色");
    const character = JSON.parse(row.payload) as CharacterTemplate;
    return {
      id: character.id, name: character.name, description: character.description,
      opening: character.persona?.sampleLine,
      world: {name: character.world.name, description: character.world.description},
      story: {name: character.scenario.name, summary: character.scenario.summary},
    };
  }
  favorites(userId: string): string[] {
    return all<{ character_id: string }>(
      this.db,
      "SELECT f.character_id FROM character_favorites f JOIN characters c ON c.id=f.character_id WHERE f.user_id=? AND c.status='published' ORDER BY f.created_at DESC, f.character_id DESC",
      userId,
    ).map((row) => row.character_id);
  }
  favoritePage(userId: string, limit: number, offset: number): FavoriteCharacterPage {
    const rows = all<{ payload: string; created_at: string }>(
      this.db,
      `SELECT c.payload, f.created_at FROM character_favorites f
       JOIN characters c ON c.id = f.character_id
       WHERE f.user_id = ? AND c.status = 'published'
       ORDER BY f.created_at DESC, f.character_id DESC LIMIT ? OFFSET ?`,
      userId, limit + 1, offset,
    );
    const items = rows.slice(0, limit).map((row) => ({
      ...this.publicCard(JSON.parse(row.payload) as CharacterTemplate),
      favoritedAt: row.created_at,
    }));
    const unavailableCount = one<{ count: number }>(
      this.db,
      `SELECT COUNT(*) AS count FROM character_favorites f
       LEFT JOIN characters c ON c.id = f.character_id
       WHERE f.user_id = ? AND (c.id IS NULL OR c.status != 'published')`,
      userId,
    )!.count;
    return { items, nextOffset: rows.length > limit ? offset + items.length : null, unavailableCount };
  }
  removeUnavailableFavorites(userId: string): { removedCount: number } {
    const result = run(
      this.db,
      `DELETE FROM character_favorites WHERE user_id = ? AND NOT EXISTS (
         SELECT 1 FROM characters c WHERE c.id = character_favorites.character_id AND c.status = 'published'
       )`,
      userId,
    );
    return { removedCount: Number(result.changes) };
  }
  favorite(userId: string, characterId: string) {
    const character = one<{ id: string }>(this.db, "SELECT id FROM characters WHERE id=? AND status='published'", characterId);
    if (!character) throw new AppError("NOT_FOUND", "角色不存在或尚未发布", 404, "请返回发现页重新选择");
    run(this.db, "INSERT OR IGNORE INTO character_favorites(user_id,character_id,created_at) VALUES(?,?,?)", userId, characterId, now());
    return { characterId, favorited: true };
  }
  unfavorite(userId: string, characterId: string) {
    run(this.db, "DELETE FROM character_favorites WHERE user_id=? AND character_id=?", userId, characterId);
    return { characterId, favorited: false };
  }
}
