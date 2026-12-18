import { it, expect } from "vitest";
import { createApp } from "../src/app.js";
it("真实 HTTP 监听完成注册、创建角色、事件和 MCP 读取", async () => {
  const { app } = createApp();
  await app.listen({ host: "127.0.0.1", port: 0 });
  try {
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("监听失败");
    const base = `http://127.0.0.1:${address.port}`;
    const send = async (path: string, body: unknown, token?: string) => {
      const r = await fetch(base + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      return { status: r.status, data: await r.json() };
    };
    expect(
      (
        await send("/api/v1/auth/register", {
          email: "http@test.com",
          password: "password123",
        })
      ).status,
    ).toBe(200);
    const token = (
      await send("/api/v1/auth/login", {
        email: "http@test.com",
        password: "password123",
      })
    ).data.token;
    const created = await send(
      "/api/v1/characters",
      { name: "HTTP 角色" },
      token,
    );
    const charId = created.data.id;
    expect(created.status).toBe(200);
    const event = await send(
      "/api/v1/events",
      {
        characterId: charId,
        event: "user_helped",
        source: "http-e2e",
        idempotencyKey: "http-1",
      },
      token,
    );
    expect(event.data.state.values.trust).toBe(28);
    const mcp = await send(
      "/mcp",
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "load_user_state", arguments: { characterId: charId } },
      },
      token,
    );
    expect(mcp.data.result.structuredContent.state.values.trust).toBe(28);
    process.stdout.write(
      `HTTP E2E: register=200 character=${charId} event trust=28 MCP trust=28\n`,
    );
  } finally {
    await app.close();
  }
});
