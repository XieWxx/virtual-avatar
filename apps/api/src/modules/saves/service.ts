import {
  AppError,
  id,
  now,
  EVENT_VERSION,
  SAVE_VERSION,
  RULE_VERSION,
  requireString,
} from "@guanwo/shared";
import type { DB } from "../../db.js";
import { all, one, run, transaction } from "../../db.js";
import type { InstanceService } from "../instances/service.js";
export class SaveService {
  constructor(
    private db: DB,
    private instances: InstanceService,
  ) {}
  list(userId: string, charId: string) {
    const inst = this.instances.get(userId, charId);
    return all<any>(
      this.db,
      "SELECT id,name,kind,save_version AS saveVersion,rule_version AS ruleVersion,created_at AS createdAt FROM saves WHERE instance_id=? AND user_id=? ORDER BY created_at DESC LIMIT 100",
      inst.id,
      userId,
    );
  }
  private snapshot(
    userId: string,
    instanceId: string,
    state: unknown,
    name: string,
    kind: "manual" | "auto",
  ) {
    const slot = {
      id: id(),
      instanceId,
      userId,
      name,
      kind,
      saveVersion: SAVE_VERSION,
      ruleVersion: RULE_VERSION,
      createdAt: now(),
    };
    run(
      this.db,
      "INSERT INTO saves VALUES(?,?,?,?,?,?,?,?,?)",
      slot.id,
      instanceId,
      userId,
      name,
      kind,
      SAVE_VERSION,
      RULE_VERSION,
      JSON.stringify(state),
      slot.createdAt,
    );
    return slot;
  }
  create(userId: string, charId: string, name: unknown) {
    const inst = this.instances.get(userId, charId);
    return this.snapshot(
      userId,
      inst.id,
      inst.state,
      requireString(name, "存档名称", 100),
      "manual",
    );
  }
  restore(userId: string, charId: string, saveId: string, confirm: unknown) {
    if (confirm !== true)
      throw new AppError(
        "CONFIRM_REQUIRED",
        "恢复存档需要明确确认",
        409,
        "请设置 confirm: true 后重试",
        { confirmRequired: true },
      );
    return transaction(this.db, () => {
      const inst = this.instances.get(userId, charId);
      const save = one<any>(
        this.db,
        "SELECT * FROM saves WHERE id=? AND instance_id=? AND user_id=?",
        saveId,
        inst.id,
        userId,
      );
      if (!save)
        throw new AppError(
          "NOT_FOUND",
          "存档不存在或无权访问",
          404,
          "请刷新当前角色的存档列表",
        );
      if (
        save.save_version !== SAVE_VERSION ||
        save.rule_version !== RULE_VERSION
      )
        throw new AppError(
          "UNSUPPORTED_VERSION",
          "存档或规则版本不兼容",
          409,
          "请使用兼容版本迁移存档",
        );
      const backup = this.snapshot(
        userId,
        inst.id,
        inst.state,
        "恢复前自动备份",
        "auto",
      );
      const at = now(),
        state = JSON.parse(save.state);
      run(
        this.db,
        "UPDATE instances SET state=?,updated_at=? WHERE id=? AND user_id=?",
        save.state,
        at,
        inst.id,
        userId,
      );
      run(
        this.db,
        "INSERT INTO state_logs(id,instance_id,user_id,kind,before_json,after_json,created_at,event,source,event_version,rule_version,summary,save_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id(),
        inst.id,
        userId,
        "restore",
        JSON.stringify(inst.state),
        save.state,
        at,
        "save_restored",
        "rest",
        EVENT_VERSION,
        RULE_VERSION,
        `已恢复存档：${save.name}`,
        saveId,
      );
      return { restored: true, backup, saveId, state };
    });
  }
}
