import { id, now, AppError, EVENT_VERSION, RULE_VERSION } from "@guanwo/shared";
import { initialState, explain, stageDescription, computeVisibleStateChange } from "@guanwo/rules";
import type { CharacterTemplate, EmotionState, RelationshipPage, RelationshipSummaryCard } from "@guanwo/domain";
import type { DB } from "../../db.js";
import { one, run, all, transaction } from "../../db.js";
import type { CharacterService } from "../characters/service.js";
export class InstanceService {
  constructor(
    private db: DB,
    private characters: CharacterService,
  ) {}
  relationships(userId: string, limit: number, offset: number): RelationshipPage {
    const rows = all<{ id: string; payload: string; state: string; updated_at: string }>(
      this.db,
      `SELECT i.id, c.payload, i.state, i.updated_at FROM instances i
       JOIN characters c ON c.id = i.character_id
       WHERE i.user_id = ? AND c.status = 'published'
       ORDER BY i.updated_at DESC, i.id DESC LIMIT ? OFFSET ?`,
      userId, limit + 1, offset,
    );
    const unavailableCount = one<{ count: number }>(
      this.db,
      `SELECT COUNT(*) AS count FROM instances i LEFT JOIN characters c ON c.id = i.character_id
       WHERE i.user_id = ? AND (c.id IS NULL OR c.status != 'published')`,
      userId,
    )?.count ?? 0;
    const items: RelationshipSummaryCard[] = rows.slice(0, limit).map((row) => {
      const character = JSON.parse(row.payload) as CharacterTemplate;
      const state = JSON.parse(row.state) as EmotionState;
      const recent = one<{ event: string | null; summary: string | null; created_at: string }>(
        this.db,
        "SELECT event,summary,created_at FROM state_logs WHERE instance_id=? AND user_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
        row.id, userId,
      );
      return {
        instanceId: row.id,
        characterId: character.id,
        characterName: character.name,
        characterDescription: character.description,
        worldName: character.world.name,
        scenarioName: character.scenario.name,
        stage: state.stage,
        attributes: character.attributes.filter((a) => a.visible).map((a) => {
          const value = state.values[a.key] ?? a.initial;
          return { key: a.key, name: a.name, value, min: a.min, max: a.max, stageDescription: stageDescription(a, value) };
        }),
        recentInteraction: recent ? { event: recent.event, summary: recent.summary ?? "", createdAt: recent.created_at } : null,
        updatedAt: row.updated_at,
      };
    });
    return { items, nextOffset: rows.length > limit ? offset + limit : null, unavailableCount };
  }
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
    const template = this.characters.get(userId, charId);
    return all<any>(
      this.db,
      "SELECT id,kind,before_json,after_json,created_at,event,source,event_version,rule_version,summary,save_id FROM state_logs WHERE instance_id=? AND user_id=? ORDER BY created_at DESC LIMIT 100",
      instance.id,
      userId,
    ).map((r) => {
      const parseHistorical = (value: string): unknown => {
        try { return JSON.parse(value); } catch { return null; }
      };
      const before = parseHistorical(r.before_json);
      const after = parseHistorical(r.after_json);
      let visibleChange = {};
      if (r.kind === "event" &&
          before && typeof before === "object" && typeof (before as any).stage === "string" && (before as any).values && typeof (before as any).values === "object" && !Array.isArray((before as any).values) &&
          after && typeof after === "object" && typeof (after as any).stage === "string" && (after as any).values && typeof (after as any).values === "object" && !Array.isArray((after as any).values)) {
        try {
          if (template.attributes.every((a) =>
            ((before as EmotionState).values[a.key] === undefined || Number.isFinite((before as EmotionState).values[a.key])) &&
            ((after as EmotionState).values[a.key] === undefined || Number.isFinite((after as EmotionState).values[a.key]))))
            visibleChange = computeVisibleStateChange(template, before as EmotionState, after as EmotionState);
        } catch { /* Historical malformed state remains readable without derived fields. */ }
      }
      return {
      id: r.id,
      kind: r.kind,
      event: r.event,
      source: r.source,
      eventVersion: r.event_version,
      ruleVersion: r.rule_version,
      summary: r.summary,
      saveId: r.save_id,
      before,
      after,
      createdAt: r.created_at,
      ...visibleChange,
    }; });
  }
}
