import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
const { app } = createApp();
beforeAll(async () => {
  await app.ready();
});
afterAll(async () => {
  await app.close();
});
async function call(
  method: string,
  url: string,
  body?: unknown,
  token?: string,
) {
  const r = await app.inject({
    method,
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload: body,
  });
  return { status: r.statusCode, data: r.json() };
}
async function mcp(token: string, method: string, params?: unknown) {
  return call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, token);
}
let alice = "",
  bob = "",
  draft = "",
  published = "",
  saveId = "";
describe("验证版主流程", () => {
  it("跨域预检允许 PUT", async () => {
    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/v1/characters/example/boundaries",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "PUT",
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-methods"]).toContain("PUT");
  });
  it("注册 / 登录", async () => {
    expect(
      (
        await call("POST", "/api/v1/auth/register", {
          email: "a@test.com",
          password: "password123",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("POST", "/api/v1/auth/register", {
          email: "b@test.com",
          password: "password123",
        })
      ).status,
    ).toBe(200);
    alice = (
      await call("POST", "/api/v1/auth/login", {
        email: "a@test.com",
        password: "password123",
      })
    ).data.token;
    bob = (
      await call("POST", "/api/v1/auth/login", {
        email: "b@test.com",
        password: "password123",
      })
    ).data.token;
    expect(alice).toBeTruthy();
    expect(bob).toBeTruthy();
    expect(
      (await call("GET", "/api/v1/auth/me", undefined, alice)).data.email,
    ).toBe("a@test.com");
    expect((await call("GET", "/api/v1/auth/me")).status).toBe(401);
    const secondary = (
      await call("POST", "/api/v1/auth/login", {
        email: "a@test.com",
        password: "password123",
      })
    ).data.token;
    expect(
      (await call("POST", "/api/v1/auth/logout", undefined, secondary)).data,
    ).toEqual({ loggedOut: true });
    expect(
      (await call("GET", "/api/v1/auth/me", undefined, secondary)).status,
    ).toBe(401);
    expect(
      (await call("GET", "/api/v1/auth/me", undefined, alice)).status,
    ).toBe(200);
  });
  it("创建草稿、分步保存和发布", async () => {
    const preset = await call("GET", "/api/v1/characters/preset");
    expect(preset.data.attributes).toHaveLength(4);
    expect(preset.data.persona.identity).toBeTruthy();
    const c = await call(
      "POST",
      "/api/v1/characters",
      { name: "测试角色" },
      alice,
    );
    draft = c.data.id;
    expect(c.data.status).toBe("draft");
    const update = await call(
      "PATCH",
      `/api/v1/characters/${draft}`,
      { world: { name: "测试世界", description: "描述" } },
      alice,
    );
    expect(update.data.version).toBe(2);
    const persona = {
      identity: "见习店员",
      personality: "谨慎而好奇",
      userAddress: "朋友",
      sampleLine: "今天也来读书吗？",
    };
    expect(
      (await call("PATCH", `/api/v1/characters/${draft}`, { persona }, alice))
        .data.persona,
    ).toEqual(persona);
    expect(
      (await call("GET", `/api/v1/characters/${draft}`, undefined, alice)).data
        .persona,
    ).toEqual(persona);
    expect(
      (
        await call(
          "PATCH",
          `/api/v1/characters/${draft}`,
          { persona: { identity: "x".repeat(501) } },
          alice,
        )
      ).status,
    ).toBe(400);
    published = (
      await call("POST", "/api/v1/characters", { name: "公开角色" }, alice)
    ).data.id;
    expect(
      (await call("POST", `/api/v1/characters/${published}/publish`, {}, alice))
        .data.status,
    ).toBe("published");
  });
  it("读取角色和独立实例状态", async () => {
    expect(
      (await call("GET", `/api/v1/characters/${draft}`, undefined, alice))
        .status,
    ).toBe(200);
    const a = await call(
      "GET",
      `/api/v1/characters/${published}/state`,
      undefined,
      alice,
    );
    const b = await call(
      "GET",
      `/api/v1/characters/${published}/state`,
      undefined,
      bob,
    );
    expect(a.data.state.values.trust).toBe(20);
    expect(a.data.id).not.toBe(b.data.id);
  });
  it("状态模拟器 dry-run 不落库", async () => {
    const before = (
      await call("GET", `/api/v1/characters/${published}/state`, undefined, bob)
    ).data.state.values.trust;
    const sim = await call(
      "POST",
      "/api/v1/events/simulate",
      { characterId: published, event: "user_helped" },
      bob,
    );
    expect(sim.data.state.values.trust).toBe(before + 8);
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/state`,
          undefined,
          bob,
        )
      ).data.state.values.trust,
    ).toBe(before);
  });
  it("合法事件写入且可解释", async () => {
    const r = await call(
      "POST",
      "/api/v1/events",
      {
        characterId: published,
        event: "user_helped",
        source: "test",
        idempotencyKey: "event-1",
        eventVersion: 1,
      },
      alice,
    );
    expect(r.status).toBe(200);
    expect(r.data.changes).toContainEqual(
      expect.objectContaining({ key: "trust", before: 20, after: 28 }),
    );
    expect(r.data.matchedRules).toContain("help");
    const eventLog = (
      await call(
        "GET",
        `/api/v1/characters/${published}/logs`,
        undefined,
        alice,
      )
    ).data[0];
    expect(eventLog).toMatchObject({
      kind: "event",
      event: "user_helped",
      source: "test",
      eventVersion: 1,
      ruleVersion: 1,
      saveId: null,
    });
    expect(eventLog.summary).toContain("user_helped");
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/state`,
          undefined,
          alice,
        )
      ).data.state.values.trust,
    ).toBe(28);
  });
  it("非法事件拒绝、用户边界优先", async () => {
    const r = await call(
      "POST",
      "/api/v1/events",
      {
        characterId: published,
        event: "fake_event",
        source: "test",
        idempotencyKey: "bad",
      },
      alice,
    );
    expect(r.status).toBe(400);
    expect(r.data.code).toBe("RULE_REJECTED");
    expect(r.data.recoveryHint).toBeTruthy();
    await call(
      "PUT",
      `/api/v1/characters/${published}/boundaries`,
      { boundaries: ["user_insulted"] },
      alice,
    );
    const blocked = await call(
      "POST",
      "/api/v1/events",
      {
        characterId: published,
        event: "user_insulted",
        source: "test",
        idempotencyKey: "blocked",
      },
      alice,
    );
    expect(blocked.status).toBe(403);
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/logs`,
          undefined,
          alice,
        )
      ).data[0],
    ).toMatchObject({
      kind: "boundary",
      event: "user_set_boundary",
      source: "rest",
      ruleVersion: 1,
    });
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/logs`,
          undefined,
          alice,
        )
      ).data.length,
    ).toBeGreaterThan(0);
  });
  it("相同幂等键不重复生效", async () => {
    const r = await call(
      "POST",
      "/api/v1/events",
      {
        characterId: published,
        event: "user_helped",
        source: "test",
        idempotencyKey: "event-1",
      },
      alice,
    );
    expect(r.data.duplicate).toBe(true);
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/state`,
          undefined,
          alice,
        )
      ).data.state.values.trust,
    ).toBe(28);
  });
  it("存档确认、恢复和自动保护", async () => {
    const save = await call(
      "POST",
      `/api/v1/characters/${published}/saves`,
      { name: "节点" },
      alice,
    );
    saveId = save.data.id;
    await call(
      "POST",
      "/api/v1/events",
      {
        characterId: published,
        event: "user_greeted",
        source: "test",
        idempotencyKey: "event-2",
      },
      alice,
    );
    expect(
      (
        await call(
          "POST",
          `/api/v1/characters/${published}/saves/${saveId}/restore`,
          { confirm: false },
          alice,
        )
      ).data.code,
    ).toBe("CONFIRM_REQUIRED");
    const restored = await call(
      "POST",
      `/api/v1/characters/${published}/saves/${saveId}/restore`,
      { confirm: true },
      alice,
    );
    expect(restored.data.backup.kind).toBe("auto");
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/logs`,
          undefined,
          alice,
        )
      ).data[0],
    ).toMatchObject({
      kind: "restore",
      event: "save_restored",
      source: "rest",
      ruleVersion: 1,
      saveId,
    });
    expect(
      (
        await call(
          "GET",
          `/api/v1/characters/${published}/saves`,
          undefined,
          alice,
        )
      ).data,
    ).toHaveLength(2);
  });
  it("REST 和 MCP 用户隔离", async () => {
    expect(
      (await call("GET", `/api/v1/characters/${draft}`, undefined, bob)).status,
    ).toBe(404);
    expect(
      (
        await call(
          "PATCH",
          `/api/v1/characters/${draft}`,
          { name: "盗改" },
          bob,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          "POST",
          `/api/v1/characters/${published}/saves/${saveId}/restore`,
          { confirm: true },
          bob,
        )
      ).status,
    ).toBe(404);
    const m = await mcp(bob, "tools/call", {
      name: "load_character",
      arguments: { characterId: draft },
    });
    expect(m.data.result.isError).toBe(true);
    const b = await mcp(bob, "tools/call", {
      name: "load_user_state",
      arguments: { characterId: published },
    });
    expect(b.data.result.structuredContent.state.values.trust).toBe(20);
  });
  it("MCP HTTP 完整调用和 PAT", async () => {
    const pat = (
      await call(
        "POST",
        "/api/v1/auth/mcp-tokens",
        { label: "测试客户端" },
        alice,
      )
    ).data;
    expect(pat.token).toMatch(/^gw_/);
    expect(
      (await call("GET", "/api/v1/auth/me", undefined, pat.token)).status,
    ).toBe(401);
    expect(
      JSON.stringify(
        (await call("GET", "/api/v1/auth/mcp-tokens", undefined, alice)).data,
      ),
    ).not.toContain(pat.token);
    expect(
      (await mcp(pat.token, "initialize")).data.result.protocolVersion,
    ).toBe("2025-03-26");
    expect((await mcp(pat.token, "ping")).data.result).toEqual({});
    expect((await mcp(pat.token, "tools/list")).data.result.tools).toHaveLength(
      7,
    );
    const list = await mcp(pat.token, "tools/call", {
      name: "list_characters",
      arguments: {},
    });
    expect(list.data.result.structuredContent.length).toBeGreaterThan(0);
    const loaded = await mcp(pat.token, "tools/call", {
      name: "load_character",
      arguments: { characterId: published },
    });
    expect(loaded.data.result.structuredContent).not.toHaveProperty("state");
    const state = await mcp(pat.token, "tools/call", {
      name: "load_user_state",
      arguments: { characterId: published },
    });
    expect(state.data.result.structuredContent.state.values.trust).toBe(28);
    const event = await mcp(pat.token, "tools/call", {
      name: "record_event",
      arguments: {
        characterId: published,
        event: "user_apologized",
        source: "mcp",
        idempotencyKey: "mcp-event-1",
      },
    });
    expect(event.data.result.structuredContent.state.values.trust).toBe(31);
    const slot = await mcp(pat.token, "tools/call", {
      name: "create_save_slot",
      arguments: { characterId: published, name: "MCP节点" },
    });
    const slotId = slot.data.result.structuredContent.id;
    expect(
      (
        await mcp(pat.token, "tools/call", {
          name: "list_save_slots",
          arguments: { characterId: published },
        })
      ).data.result.structuredContent.length,
    ).toBeGreaterThan(0);
    expect(
      (
        await mcp(pat.token, "tools/call", {
          name: "restore_save_slot",
          arguments: { characterId: published, saveId: slotId, confirm: false },
        })
      ).data.result.isError,
    ).toBe(true);
    expect(
      (
        await mcp(pat.token, "tools/call", {
          name: "restore_save_slot",
          arguments: { characterId: published, saveId: slotId, confirm: true },
        })
      ).data.result.structuredContent.restored,
    ).toBe(true);
    await call(
      "DELETE",
      `/api/v1/auth/mcp-tokens/${pat.meta.id}`,
      undefined,
      alice,
    );
    expect((await mcp(pat.token, "ping")).status).toBe(401);
  });
});
