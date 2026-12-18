import {
  API_VERSION,
  EVENT_VERSION,
  SAVE_VERSION,
  RULE_VERSION,
} from "@guanwo/shared";
export const versions = {
  api: API_VERSION,
  eventVersion: EVENT_VERSION,
  saveVersion: SAVE_VERSION,
  ruleVersion: RULE_VERSION,
};
const str = { type: "string" };
const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export const tools = [
  {
    name: "list_characters",
    description: "列出可访问角色",
    inputSchema: obj({}, []),
  },
  {
    name: "load_character",
    description: "读取角色定义",
    inputSchema: obj({ characterId: str }, ["characterId"]),
  },
  {
    name: "load_user_state",
    description: "读取用户角色状态",
    inputSchema: obj({ characterId: str }, ["characterId"]),
  },
  {
    name: "record_event",
    description: "提交标准事件",
    inputSchema: obj(
      {
        characterId: str,
        event: str,
        source: str,
        idempotencyKey: str,
        eventVersion: { type: "integer" },
      },
      ["characterId", "event", "source", "idempotencyKey"],
    ),
  },
  {
    name: "list_save_slots",
    description: "列出存档",
    inputSchema: obj({ characterId: str }, ["characterId"]),
  },
  {
    name: "create_save_slot",
    description: "创建手动存档",
    inputSchema: obj({ characterId: str, name: str }, ["characterId", "name"]),
  },
  {
    name: "restore_save_slot",
    description: "恢复存档",
    inputSchema: obj(
      { characterId: str, saveId: str, confirm: { type: "boolean" } },
      ["characterId", "saveId", "confirm"],
    ),
  },
];
export type RegisterRequest = { email: string; password: string };
export type LoginRequest = RegisterRequest;
export type EventCommand = {
  characterId: string;
  event: string;
  source: string;
  idempotencyKey: string;
  eventVersion?: 1;
};
export type SaveCreateRequest = { name: string };
export type SaveRestoreRequest = { confirm: true };
export type ErrorResponse = {
  code: string;
  message: string;
  details: unknown;
  recoveryHint: string;
  requestId: string;
};
export type EventEnvelope = {
  eventVersion: 1;
  ruleVersion: 1;
  event: string;
  source: string;
  idempotencyKey: string;
  occurredAt: string;
};
export type SaveEnvelope<TState = unknown> = {
  saveVersion: 1;
  ruleVersion: 1;
  state: TState;
  createdAt: string;
};
