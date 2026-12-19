import { AppError, requireString } from "@guanwo/shared";
export type User = { id: string; email: string; createdAt: string };
export type World = { name: string; description: string };
export type Scenario = { name: string; summary: string };
export type AttributeDefinition = {
  key: string;
  name: string;
  min: number;
  max: number;
  initial: number;
  visible: boolean;
  stages: { max: number; description: string }[];
};
export type RuleDefinition = {
  id: string;
  event: string;
  priority?: number;
  minAttribute?: { key: string; value: number };
  requiredStage?: string;
  deltas: Record<string, number>;
  cooldownSeconds?: number;
  once?: boolean;
  nextStage?: string;
  achievementId?: string;
  expressionHint?: string;
};
export type AchievementDefinition = {
  id: string;
  name: string;
  description: string;
};
export type CharacterTemplate = {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  world: World;
  scenario: Scenario;
  persona?: {
    identity?: string;
    personality?: string;
    userAddress?: string;
    sampleLine?: string;
  };
  attributes: AttributeDefinition[];
  rules: RuleDefinition[];
  achievements: AchievementDefinition[];
  status: "draft" | "published";
  version: number;
  createdAt: string;
  updatedAt: string;
};
export type PublicCharacterCard = {
  id: string;
  name: string;
  description: string;
  worldName: string;
  scenarioName: string;
  sampleLine?: string;
};
export type PublicCharacterPage = { items: PublicCharacterCard[]; nextOffset: number | null };
export type FavoriteCharacterCard = PublicCharacterCard & { favoritedAt: string };
export type FavoriteCharacterPage = {
  items: FavoriteCharacterCard[];
  nextOffset: number | null;
  unavailableCount: number;
};
export type RelationshipAttributeSnapshot = { key: string; name: string; value: number; min: number; max: number; stageDescription: string };
export type RelationshipSummaryCard = {
  instanceId: string; characterId: string; characterName: string; characterDescription: string;
  worldName: string; scenarioName: string; stage: string;
  attributes: RelationshipAttributeSnapshot[];
  recentInteraction: { event: string | null; summary: string; createdAt: string } | null;
  updatedAt: string;
};
export type RelationshipPage = { items: RelationshipSummaryCard[]; nextOffset: number | null; unavailableCount: number };
export type VisibleAttributeDelta = { key: string; name: string; before: number; after: number; delta: number; min: number; max: number; stageDescription: string };
export type VisibleStateChange = { stageBefore: string; stageAfter: string; visibleChanges: VisibleAttributeDelta[] };
export type PublicCharacterDetail = {
  id: string; name: string; description: string; opening?: string;
  world: {name: string; description: string};
  story: {name: string; summary: string};
  initialScene?: string;
};
export type EmotionState = {
  values: Record<string, number>;
  stage: string;
  achievements: string[];
  ruleUses: Record<string, string>;
};
export type CharacterInstance = {
  id: string;
  userId: string;
  characterId: string;
  state: EmotionState;
  boundaries: string[];
  createdAt: string;
  updatedAt: string;
};
export type EventRecord = {
  id: string;
  instanceId: string;
  userId: string;
  event: string;
  source: string;
  idempotencyKey: string;
  eventVersion: number;
  ruleVersion: number;
  result: unknown;
  createdAt: string;
};
export type StateChangeLog = {
  id: string;
  instanceId: string;
  userId: string;
  kind: "event" | "restore" | "boundary";
  event: string | null;
  source: string | null;
  eventVersion: number | null;
  ruleVersion: number | null;
  summary: string | null;
  saveId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
  stageBefore?: string;
  stageAfter?: string;
  visibleChanges?: VisibleAttributeDelta[];
};
export type SaveSlot = {
  id: string;
  instanceId: string;
  userId: string;
  name: string;
  kind: "manual" | "auto";
  saveVersion: number;
  ruleVersion: number;
  state: EmotionState;
  createdAt: string;
};
export type McpTokenMeta = {
  id: string;
  userId: string;
  label: string;
  prefix: string;
  createdAt: string;
  revokedAt: string | null;
};
export const STANDARD_EVENTS = [
  "user_greeted",
  "user_helped",
  "user_shared_secret",
  "user_apologized",
  "user_insulted",
  "user_ignored",
  "user_praised",
  "story_progressed",
  "user_set_boundary",
  "user_thanked",
] as const;
export const STAGES = ["stranger", "acquaintance", "friend", "close"] as const;
type TemplateLocation = { step: 1 | 2 | 3 | 4; field: string; index?: number };
function invalid(message: string, details: TemplateLocation): never {
  throw new AppError("VALIDATION", message, 400, "请检查对应字段后重试", details);
}
function stringField(value: unknown, name: string, max: number, details: TemplateLocation) {
  try {
    return requireString(value, name, max);
  } catch (error) {
    if (error instanceof AppError && error.code === "VALIDATION")
      throw new AppError(error.code, error.message, error.status, error.recoveryHint, details);
    throw error;
  }
}
export function validateTemplate(t: CharacterTemplate) {
  if (!t || typeof t !== "object")
    invalid("角色定义无效", { step: 1, field: "name" });
  stringField(t.name, "角色名称", 100, { step: 1, field: "name" });
  stringField(t.description, "角色说明", 2000, { step: 1, field: "description" });
  if (!t.world || !t.scenario)
    invalid("世界和剧情信息不能为空", { step: 2, field: !t.world ? "world" : "scenario" });
  stringField(t.world.name, "世界名称", 100, { step: 2, field: "world.name" });
  stringField(t.world.description, "世界说明", 2000, { step: 2, field: "world.description" });
  stringField(t.scenario.name, "剧情名称", 100, { step: 2, field: "scenario.name" });
  stringField(t.scenario.summary, "剧情简介", 2000, { step: 2, field: "scenario.summary" });
  if (t.persona !== undefined) {
    if (!t.persona || typeof t.persona !== "object" || Array.isArray(t.persona))
      invalid("角色人设无效", { step: 3, field: "persona" });
    for (const [key, label, max] of [
      ["identity", "身份", 500],
      ["personality", "性格与动机", 1000],
      ["userAddress", "对用户的称呼", 100],
      ["sampleLine", "代表台词", 500],
    ] as const) {
      if (t.persona[key] !== undefined)
        stringField(t.persona[key], label, max, { step: 3, field: `persona.${key}` });
    }
  }
  if (
    !Array.isArray(t.attributes) ||
    t.attributes.length < 3 ||
    t.attributes.length > 5
  )
    invalid("核心属性须为 3～5 个", { step: 4, field: "attributes" });
  if (!Array.isArray(t.rules) || t.rules.length < 3 || t.rules.length > 30)
    invalid("规则须为 3～30 条", { step: 4, field: "rules" });
  if (!Array.isArray(t.achievements) || t.achievements.length > 20)
    invalid("成就定义无效", { step: 4, field: "achievements" });
  const keys = new Set<string>();
  for (const [index, a] of t.attributes.entries()) {
    if (!a || typeof a !== "object")
      invalid("属性定义无效", { step: 4, field: "attributes", index });
    stringField(a.key, "属性 key", 60, { step: 4, field: "attributes.key", index });
    stringField(a.name, "属性名称", 100, { step: 4, field: "attributes.name", index });
    if (
      !/^[a-z][a-z0-9_]*$/.test(a.key) ||
      keys.has(a.key) ||
      !Number.isFinite(a.min) ||
      !Number.isFinite(a.max) ||
      a.min >= a.max ||
      !Number.isFinite(a.initial) ||
      a.initial < a.min ||
      a.initial > a.max ||
      typeof a.visible !== "boolean" ||
      !Array.isArray(a.stages) ||
      !a.stages.length
    )
      invalid("属性定义无效", { step: 4, field: "attributes", index });
    let previous = a.min - 1;
    for (const [stageIndex, stage] of a.stages.entries()) {
      if (
        !Number.isFinite(stage?.max) ||
        stage.max <= previous ||
        stage.max > a.max
      )
        invalid("属性阶段范围无效", { step: 4, field: `attributes.stages.${stageIndex}.max`, index });
      stringField(stage.description, "阶段描述", 200, { step: 4, field: `attributes.stages.${stageIndex}.description`, index });
      previous = stage.max;
    }
    if (previous !== a.max)
      invalid("属性阶段必须覆盖最大值", { step: 4, field: "attributes.stages", index });
    keys.add(a.key);
  }
  const achievements = new Set<string>();
  for (const [index, a] of t.achievements.entries()) {
    stringField(a?.id, "成就 ID", 60, { step: 4, field: "achievements.id", index });
    stringField(a?.name, "成就名称", 100, { step: 4, field: "achievements.name", index });
    stringField(a?.description, "成就描述", 500, { step: 4, field: "achievements.description", index });
    if (achievements.has(a.id))
      invalid("成就 ID 重复", { step: 4, field: "achievements.id", index });
    achievements.add(a.id);
  }
  const ruleIds = new Set<string>();
  for (const [index, r] of t.rules.entries()) {
    stringField(r?.id, "规则 ID", 60, { step: 4, field: "rules.id", index });
    if (ruleIds.has(r.id)) invalid("规则 ID 重复", { step: 4, field: "rules.id", index });
    ruleIds.add(r.id);
    if (!STANDARD_EVENTS.includes(r.event as any))
      invalid("规则使用了非标准事件", { step: 4, field: "rules.event", index });
    if (
      r.priority !== undefined &&
      (!Number.isInteger(r.priority) || r.priority < 3 || r.priority > 6)
    )
      invalid("创作者规则优先级须为 3～6", { step: 4, field: "rules.priority", index });
    if (!r.deltas || typeof r.deltas !== "object" || Array.isArray(r.deltas))
      invalid("规则增量无效", { step: 4, field: "rules.deltas", index });
    for (const [k, v] of Object.entries(r.deltas))
      if (!keys.has(k) || !Number.isFinite(v) || Math.abs(v) > 100)
        invalid("规则增量无效", { step: 4, field: "rules.deltas", index });
    if (
      r.minAttribute &&
      (!keys.has(r.minAttribute.key) || !Number.isFinite(r.minAttribute.value))
    )
      invalid("规则属性阈值无效", { step: 4, field: "rules.minAttribute", index });
    if (r.requiredStage && !STAGES.includes(r.requiredStage as any))
      invalid("规则关系阶段无效", { step: 4, field: "rules.requiredStage", index });
    if (r.nextStage && !STAGES.includes(r.nextStage as any))
      invalid("规则目标阶段无效", { step: 4, field: "rules.nextStage", index });
    if (r.achievementId && !achievements.has(r.achievementId))
      invalid("规则成就不存在", { step: 4, field: "rules.achievementId", index });
    if (
      r.cooldownSeconds !== undefined &&
      (!Number.isInteger(r.cooldownSeconds) ||
        r.cooldownSeconds < 0 ||
        r.cooldownSeconds > 31536000)
    )
      invalid("规则冷却时间无效", { step: 4, field: "rules.cooldownSeconds", index });
    if (r.once !== undefined && typeof r.once !== "boolean")
      invalid("规则单次标记无效", { step: 4, field: "rules.once", index });
    if (r.expressionHint !== undefined)
      stringField(r.expressionHint, "表达提示", 300, { step: 4, field: "rules.expressionHint", index });
  }
  const uniqueEvents = new Set(t.rules.map((r) => r.event));
  if (uniqueEvents.size < 3 || uniqueEvents.size > 5)
    throw new AppError("VALIDATION", "规则须覆盖 3～5 种不同标准事件", 400, "请为至少 3 种、最多 5 种不同标准事件配置受限规则", { step: 4, field: "rules", uniqueEventCount: uniqueEvents.size });
  return t;
}
