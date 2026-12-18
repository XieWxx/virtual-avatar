import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase } from "../src/db.js";

it("启动时为旧版状态日志表增加可追溯字段", () => {
  const directory = mkdtempSync(join(tmpdir(), "guanwo-migration-"));
  const path = join(directory, "old.sqlite");
  try {
    const old = new DatabaseSync(path);
    old.exec(
      "CREATE TABLE state_logs(id TEXT PRIMARY KEY,instance_id TEXT,user_id TEXT,kind TEXT,before_json TEXT,after_json TEXT,created_at TEXT)",
    );
    old.close();

    const upgraded = openDatabase(path);
    const fields = (
      upgraded.prepare("PRAGMA table_info(state_logs)").all() as {
        name: string;
      }[]
    ).map((column) => column.name);
    expect(fields).toEqual(
      expect.arrayContaining([
        "event",
        "source",
        "event_version",
        "rule_version",
        "summary",
        "save_id",
      ]),
    );
    upgraded.close();

    expect(() => openDatabase(path).close()).not.toThrow();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
