import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { validateTemplate } from "@guanwo/domain";
import { companionTemplate } from "@guanwo/rules";

describe("登录与模板校验", () => {
  it("登录时在密码派生前拒绝超长输入", async () => {
    const { app } = createApp();
    try {
      await app.ready();
      const register = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "limit@test.com", password: "password123" } });
      expect(register.statusCode).toBe(200);
      const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "limit@test.com", password: "x".repeat(1000) } });
      expect(login.statusCode).toBe(400);
      expect(login.json().code).toBe("VALIDATION");
      const email = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: `${"x".repeat(250)}@test.com`, password: "password123" } });
      expect(email.statusCode).toBe(400);
      expect(email.json().code).toBe("VALIDATION");
    } finally {
      await app.close();
    }
  });

  it("规则须覆盖 3 到 5 种不同标准事件", () => {
    const base = companionTemplate();
    for (const events of [
      ["user_greeted", "user_greeted", "user_greeted"],
      ["user_greeted", "user_helped", "user_helped"],
      ["user_greeted", "user_helped", "user_shared_secret", "user_apologized", "user_insulted", "user_ignored"],
    ]) {
      const template = structuredClone(base);
      template.rules = events.map((event, index) => ({ id: `rule-${index}`, event, deltas: { trust: 1 } }));
      try {
        validateTemplate(template);
        throw new Error("预期模板被拒绝");
      } catch (error: any) {
        expect(error.code).toBe("VALIDATION");
        expect(error.details).toMatchObject({ step: 4, field: "rules", uniqueEventCount: new Set(events).size });
      }
    }
  });

  it("属性阶段未覆盖最大值时提供属性索引", () => {
    const template = structuredClone(companionTemplate());
    template.attributes[1].stages.at(-1)!.max -= 1;
    try {
      validateTemplate(template);
      throw new Error("预期模板被拒绝");
    } catch (error: any) {
      expect(error.code).toBe("VALIDATION");
      expect(error.details).toMatchObject({ step: 4, field: "attributes.stages", index: 1 });
    }
  });
});

describe("首次实例并发读取", () => {
  it("REST 与 MCP 并发读取均返回同一实例 ID", async () => {
    const { app } = createApp();
    try {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (!address || typeof address === "string") throw new Error("监听失败");
      const base = `http://127.0.0.1:${address.port}`;
      const post = async (url: string, payload: unknown, token?: string) => {
        const response = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(payload) });
        return { status: response.status, data: await response.json() };
      };
      expect((await post("/api/v1/auth/register", { email: "parallel@test.com", password: "password123" })).status).toBe(200);
      const token = (await post("/api/v1/auth/login", { email: "parallel@test.com", password: "password123" })).data.token;
      const characterId = (await post("/api/v1/characters", { name: "并发角色" }, token)).data.id;
      const state = async () => {
        const response = await fetch(`${base}/api/v1/characters/${characterId}/state`, { headers: { authorization: `Bearer ${token}` } });
        return { status: response.status, data: await response.json() };
      };
      const mcp = async () => post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "load_user_state", arguments: { characterId } } }, token);
      const results = await Promise.all([state(), state(), mcp(), mcp()]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      const ids = results.map((r, index) => index < 2 ? r.data.id : r.data.result.structuredContent.id);
      expect(new Set(ids).size).toBe(1);
    } finally {
      await app.close();
    }
  });
});
