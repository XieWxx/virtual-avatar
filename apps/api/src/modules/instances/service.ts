import { id, now, AppError, EVENT_VERSION, RULE_VERSION } from "@guanwo/shared";
import { initialState, explain } from "@guanwo/rules";
import type { DB } from "../../db.js";
import { one, run, all, transaction } from "../../db.js";
import type { CharacterService } from "../characters/service.js";
export class InstanceService {
  constructor(
    private db: DB,
    private characters: CharacterService,
  ) {}
  get(userId: string, charId: string) {
    const t = this.characters.get(userId, charId);
    const at = now();
    run(
      this.db,
      "INSERT OR IGNORE INTO instances VALUES(?,?,?,?,?,?,?)",
      id(),
      userId,
      charId,
      JSON.stringify(initialState(t)),
      JSON.stringify([]),
      at,
      at,
    );
    const row = one<any>(
      this.db,
      "SELECT * FROM instances WHERE user_id=? AND character_id=?",
      userId,
      charId,
    );
    if (!row) throw new AppError("INTERNAL", "实例读取失败", 500);
    return {
      id: row.id,
      userId,
      characterId: charId,
      state: JSON.parse(row.state),
      boundaries: JSON.parse(row.boundaries),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      explanation: explain(t, JSON.parse(row.state)),
    };
  }
  setBoundaries(userId: string, charId: string, value: unknown) {
    const instance = this.get(userId, charId);
    if (
      !Array.isArray(value) ||
      value.some((x) => typeof x !== "string") ||
      value.length > 20
    )
      throw new AppError("VALIDATION", "边界必须是字符串数组，最多 20 项");
    const before = instance.boundaries,
      at = now();
    transaction(this.db, () => {
      run(
        this.db,
        "UPDATE instances SET boundaries=?,updated_at=? WHERE id=? AND user_id=?",
        JSON.stringify(value),
        at,
        instance.id,
        userId,
      );
      run(
        this.db,
        "INSERT INTO state_logs(id,instance_id,user_id,kind,before_json,after_json,created_at,event,source,event_version,rule_version,summary,save_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id(),
        instance.id,
        userId,
        "boundary",
        JSON.stringify(before),
        JSON.stringify(value),
        at,
        "user_set_boundary",
        "rest",
        EVENT_VERSION,
        RULE_VERSION,
        "用户边界已更新",
        null,
      );
    });
    return this.get(userId, charId);
  }
  logs(userId: string, charId: string) {
    const instance = this.get(userId, charId);
    return all<any>(
      this.db,
      "SELECT id,kind,before_json,after_json,created_at,event,source,event_version,rule_version,summary,save_id FROM state_logs WHERE instance_id=? AND user_id=? ORDER BY created_at DESC LIMIT 100",
      instance.id,
      userId,
    ).map((r) => ({
      id: r.id,
      kind: r.kind,
      event: r.event,
      source: r.source,
      eventVersion: r.event_version,
      ruleVersion: r.rule_version,
      summary: r.summary,
      saveId: r.save_id,
      before: JSON.parse(r.before_json),
      after: JSON.parse(r.after_json),
      createdAt: r.created_at,
    }));
  }
}
