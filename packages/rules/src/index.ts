import type {
  CharacterTemplate,
  EmotionState,
  RuleDefinition,
  VisibleStateChange,
} from "@guanwo/domain";
import { STANDARD_EVENTS, STAGES } from "@guanwo/domain";
import { AppError } from "@guanwo/shared";
export const RULE_PRIORITY = {
  platformSafety: 0,
  userBoundary: 1,
  world: 2,
  character: 3,
  behavior: 4,
  relationship: 5,
  expression: 6,
} as const;
export function initialState(t: CharacterTemplate): EmotionState {
  return {
    values: Object.fromEntries(t.attributes.map((a) => [a.key, a.initial])),
    stage: "stranger",
    achievements: [],
    ruleUses: {},
  };
}
export function stageDescription(a: CharacterTemplate["attributes"][number], value: number): string {
  return a.stages.find((stage) => value <= stage.max)?.description ?? "当前状态";
}
export function computeVisibleStateChange(t: CharacterTemplate, beforeState: EmotionState, afterState: EmotionState): VisibleStateChange {
  return {
    stageBefore: beforeState.stage,
    stageAfter: afterState.stage,
    visibleChanges: t.attributes.filter((a) => a.visible).map((a) => {
      const before = beforeState.values[a.key] ?? a.initial;
      const after = afterState.values[a.key] ?? a.initial;
      return { key: a.key, name: a.name, before, after, delta: after - before, min: a.min, max: a.max, stageDescription: stageDescription(a, after) };
    }),
  };
}
export function explain(t: CharacterTemplate, s: EmotionState) {
  return {
    stage: s.stage,
    attributes: t.attributes
      .filter((a) => a.visible)
      .map((a) => ({
        key: a.key,
        name: a.name,
        value: s.values[a.key],
        description:
          a.stages.find((x) => s.values[a.key] <= x.max)?.description ??
          a.stages.at(-1)?.description ??
          "",
      })),
    achievements: s.achievements,
  };
}
export function evaluate(
  t: CharacterTemplate,
  s: EmotionState,
  event: string,
  boundaries: string[],
  at: string,
) {
  if (!STANDARD_EVENTS.includes(event as any))
    throw new AppError(
      "RULE_REJECTED",
      "事件不在标准白名单中",
      400,
      "请使用标准事件类型",
      { event },
    );
  if (boundaries.includes(event))
    throw new AppError(
      "RULE_REJECTED",
      "该事件被用户边界禁止",
      403,
      "请尊重用户边界并选择其他事件",
      { event },
    );
  const state: EmotionState = structuredClone(s);
  const changes: {
    key: string;
    before: number;
    after: number;
    ruleId: string;
  }[] = [];
  const matched: string[] = [];
  const hints: string[] = [];
  for (const r of [...t.rules]
    .filter((x) => x.event === event)
    .sort((a, b) => (a.priority ?? 4) - (b.priority ?? 4))) {
    if (
      r.minAttribute &&
      (state.values[r.minAttribute.key] ?? -Infinity) < r.minAttribute.value
    )
      continue;
    if (r.requiredStage && r.requiredStage !== state.stage) continue;
    const used = state.ruleUses[r.id];
    if (r.once && used) continue;
    if (
      r.cooldownSeconds &&
      used &&
      Date.parse(at) - Date.parse(used) < r.cooldownSeconds * 1000
    )
      continue;
    matched.push(r.id);
    for (const [key, delta] of Object.entries(r.deltas)) {
      const def = t.attributes.find((a) => a.key === key);
      if (!def) continue;
      const before = state.values[key];
      const after = Math.max(def.min, Math.min(def.max, before + delta));
      state.values[key] = after;
      changes.push({ key, before, after, ruleId: r.id });
    }
    if (r.nextStage && STAGES.includes(r.nextStage as any))
      state.stage = r.nextStage;
    if (
      r.achievementId &&
      t.achievements.some((a) => a.id === r.achievementId) &&
      !state.achievements.includes(r.achievementId)
    )
      state.achievements.push(r.achievementId);
    if (r.expressionHint) hints.push(r.expressionHint);
    state.ruleUses[r.id] = at;
  }
  if (!matched.length)
    throw new AppError(
      "RULE_REJECTED",
      "事件未命中可执行规则",
      400,
      "请检查角色规则、关系阶段或冷却时间",
      { event },
    );
  return {
    state,
    ...computeVisibleStateChange(t, s, state),
    changes,
    matchedRules: matched,
    expressionHints: hints,
    summary: `事件 ${event} 已生效，命中 ${matched.length} 条规则，产生 ${changes.length} 项属性变化。`,
  };
}
export function companionTemplate() {
  return {
    name: "雨夜书店的林晚",
    description: "在雨夜书店相遇的温柔伙伴",
    world: { name: "雨巷小城", description: "一座总在下雨的海边小城" },
    scenario: { name: "初遇", summary: "在书店相遇并逐渐建立信任" },
    persona: {
      identity: "雨夜书店的店员，熟悉小城的旧故事",
      personality: "温柔谨慎，想守护书店，也希望逐渐学会信任他人",
      userAddress: "你",
      sampleLine: "雨还没停，要不要在这里多坐一会儿？",
    },
    attributes: [
      {
        key: "trust",
        name: "信任",
        min: 0,
        max: 100,
        initial: 20,
        visible: true,
        stages: [
          { max: 39, description: "仍在观察你" },
          { max: 69, description: "逐渐信任你" },
          { max: 100, description: "十分信任你" },
        ],
      },
      {
        key: "affection",
        name: "好感",
        min: 0,
        max: 100,
        initial: 20,
        visible: true,
        stages: [
          { max: 49, description: "相处自然" },
          { max: 100, description: "愿意亲近" },
        ],
      },
      {
        key: "energy",
        name: "精力",
        min: 0,
        max: 100,
        initial: 70,
        visible: true,
        stages: [
          { max: 39, description: "有些疲惫" },
          { max: 100, description: "精神不错" },
        ],
      },
      {
        key: "comfort",
        name: "安全感",
        min: 0,
        max: 100,
        initial: 30,
        visible: true,
        stages: [
          { max: 49, description: "保持谨慎" },
          { max: 100, description: "感到安心" },
        ],
      },
    ],
    rules: [
      {
        id: "greet",
        event: "user_greeted",
        deltas: { affection: 2 },
        expressionHint: "友好回应",
      },
      {
        id: "help",
        event: "user_helped",
        deltas: { trust: 8, comfort: 4 },
        achievementId: "first_help",
        expressionHint: "表达感谢",
      },
      {
        id: "secret",
        event: "user_shared_secret",
        minAttribute: { key: "trust", value: 20 },
        deltas: { trust: 5, comfort: 3 },
        once: true,
        achievementId: "trusted",
      },
      {
        id: "apology",
        event: "user_apologized",
        deltas: { trust: 3, comfort: 2 },
      },
      {
        id: "insult",
        event: "user_insulted",
        deltas: { trust: -10, comfort: -8 },
      },
    ] as RuleDefinition[],
    achievements: [
      { id: "first_help", name: "伸出援手", description: "第一次帮助角色" },
      { id: "trusted", name: "秘密分享", description: "第一次分享秘密" },
    ],
  };
}
