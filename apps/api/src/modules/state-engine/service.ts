import {
  AppError,
  id,
  now,
  EVENT_VERSION,
  RULE_VERSION,
  requireString,
} from "@guanwo/shared";
import { evaluate, initialState } from "@guanwo/rules";
import type { DB } from "../../db.js";
import { one, run, transaction } from "../../db.js";
import type { CharacterService } from "../characters/service.js";
import type { InstanceService } from "../instances/service.js";
export class StateEngineService {
  constructor(
    private db: DB,
    private characters: CharacterService,
    private instances: InstanceService,
  ) {}
  simulate(userId: string, input: any) {
    const t = this.characters.get(
      userId,
      requireString(input?.characterId, "角色 ID"),
    );
    const row = one<any>(
      this.db,
      "SELECT state,boundaries FROM instances WHERE user_id=? AND character_id=?",
      userId,
      t.id,
    );
    const state = row ? JSON.parse(row.state) : initialState(t),
      boundaries = row ? JSON.parse(row.boundaries) : [];
    return evaluate(
      t,
      state,
      requireString(input?.event, "事件"),
      boundaries,
      now(),
    );
  }
  record(userId: string, input: any) {
    const charId = requireString(input?.characterId, "角色 ID"),
      event = requireString(input?.event, "事件"),
      source = requireString(input?.source, "来源", 100),
      key = requireString(input?.idempotencyKey, "幂等键", 200);
    if (
      input.eventVersion !== undefined &&
      input.eventVersion !== EVENT_VERSION
    )
      throw new AppError(
        "UNSUPPORTED_VERSION",
        "不支持的事件版本",
        400,
        "请升级客户端事件协议",
      );
    return transaction(this.db, () => {
      const t = this.characters.get(userId, charId),
        inst = this.instances.get(userId, charId);
      const previous = one<any>(
        this.db,
        "SELECT id,event,source,event_version,rule_version,result FROM events WHERE user_id=? AND instance_id=? AND idempotency_key=?",
        userId,
        inst.id,
        key,
      );
      if (previous) {
        if (previous.event !== event || previous.source !== source)
          throw new AppError(
            "CONFLICT",
            "幂等键已用于其他事件",
            409,
            "请为新事件生成新的幂等键",
          );
        return { ...JSON.parse(previous.result), eventId: previous.id, eventVersion: previous.event_version, ruleVersion: previous.rule_version, duplicate: true };
      }
      const at = now(),
        result = evaluate(t, inst.state, event, inst.boundaries, at),
        eventId = id();
      run(
        this.db,
        "UPDATE instances SET state=?,updated_at=? WHERE id=? AND user_id=?",
        JSON.stringify(result.state),
        at,
        inst.id,
        userId,
      );
      run(
        this.db,
        "INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?)",
        eventId,
        inst.id,
        userId,
        event,
        source,
        key,
        EVENT_VERSION,
        RULE_VERSION,
        JSON.stringify(result),
        at,
      );
      run(
        this.db,
        "INSERT INTO state_logs(id,instance_id,user_id,kind,before_json,after_json,created_at,event,source,event_version,rule_version,summary,save_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id(),
        inst.id,
        userId,
        "event",
        JSON.stringify(inst.state),
        JSON.stringify(result.state),
        at,
        event,
        source,
        EVENT_VERSION,
        RULE_VERSION,
        result.summary,
        null,
      );
      return {
        ...result,
        eventId,
        eventVersion: EVENT_VERSION,
        ruleVersion: RULE_VERSION,
        duplicate: false,
      };
    });
  }
}
