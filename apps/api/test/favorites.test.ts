import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const base = "/api/v1/me/favorites/characters";

describe("我的收藏", () => {
  it("所有读写接口均要求有效 Bearer 会话", async () => {
    const { app } = createApp();
    try {
      for (const [method, url] of [
        ["GET", base], ["GET", `${base}?limit=1&offset=0`],
        ["PUT", `${base}/missing`], ["DELETE", `${base}/missing`],
        ["DELETE", `${base}/unavailable`],
      ]) {
        for (const authorization of [undefined, "Bearer invalid-token"]) {
          const response = await app.inject({ method, url, headers: authorization ? { authorization } : {} });
          expect(response.statusCode).toBe(401);
          expect(response.json().code).toBe("UNAUTHORIZED");
        }
      }
    } finally { await app.close(); }
  });

  it("拒绝不完整、重复、未知及越界的分页参数，保留无参 ID 列表", async () => {
    const { app } = createApp();
    try {
      const send = (method: string, url: string, payload?: unknown, token?: string) =>
        app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
      await send("POST", "/api/v1/auth/register", { email: "favorite-query@test.com", password: "password123" });
      const token = (await send("POST", "/api/v1/auth/login", { email: "favorite-query@test.com", password: "password123" })).json().token;
      expect((await send("GET", base, undefined, token)).json()).toEqual([]);
      for (const query of [
        "limit=1", "offset=0", "limit=0&offset=0", "limit=51&offset=0",
        "limit=1&offset=-1", "limit=1&offset=100001", "limit=1.5&offset=0",
        "limit=x&offset=0", "limit=&offset=0", "limit=1&offset=",
        "limit=+1&offset=0", "limit=1e1&offset=0", "limit=1&offset=0.5",
        "limit=1&limit=2&offset=0", "limit=1&offset=0&offset=1",
        "limit=1&offset=0&userId=someone-else", "unknown=1",
      ]) {
        const response = await send("GET", `${base}?${query}`, undefined, token);
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe("VALIDATION");
      }
      expect((await send("GET", `${base}?limit=50&offset=100000`, undefined, token)).json()).toEqual({ items: [], nextOffset: null, unavailableCount: 0 });
    } finally { await app.close(); }
  });

  it("稳定分页、公开字段白名单、双账号隔离与下架清理", async () => {
    const { app, db } = createApp();
    try {
      const send = (method: string, url: string, payload?: unknown, token?: string) =>
        app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
      const login = async (email: string) => {
        expect((await send("POST", "/api/v1/auth/register", { email, password: "password123" })).statusCode).toBe(200);
        return (await send("POST", "/api/v1/auth/login", { email, password: "password123" })).json();
      };
      const a = await login("favorite-a@test.com");
      const b = await login("favorite-b@test.com");
      const create = async (name: string) => {
        const draft = (await send("POST", "/api/v1/characters", {
          name, description: `私有简介-${name}`,
          world: { name: "公开世界", description: "世界内容" },
          scenario: { name: "公开故事", summary: "故事内容" },
          persona: { sampleLine: "公开示例", identity: "私有人设" },
        }, a.token)).json();
        return draft;
      };
      const drafts = await Promise.all([create("甲"), create("乙"), create("丙"), create("丁")]);
      for (const draft of drafts) {
        expect((await send("PUT", `${base}/${draft.id}`, undefined, a.token)).statusCode).toBe(404);
        expect((await send("POST", `/api/v1/characters/${draft.id}/publish`, undefined, a.token)).statusCode).toBe(200);
        expect((await send("PUT", `${base}/${draft.id}`, undefined, a.token)).statusCode).toBe(200);
        expect((await send("PUT", `${base}/${draft.id}`, undefined, a.token)).statusCode).toBe(200);
      }
      expect((await send("PUT", `${base}/missing`, undefined, a.token)).statusCode).toBe(404);
      const [first, second, third, fourth] = drafts;
      db.prepare("UPDATE character_favorites SET created_at=? WHERE user_id=? AND character_id IN (?,?,?)")
        .run("2026-01-01T00:00:00.000Z", a.user.id, first.id, second.id, third.id);
      db.prepare("UPDATE character_favorites SET created_at=? WHERE user_id=? AND character_id=?")
        .run("2025-01-01T00:00:00.000Z", a.user.id, fourth.id);
      const ordered = [first.id, second.id, third.id].sort().reverse().concat(fourth.id);
      expect((await send("GET", base, undefined, a.token)).json()).toEqual(ordered);
      expect((await send("GET", base, undefined, b.token)).json()).toEqual([]);
      expect((await send("GET", `${base}?limit=2&offset=0`, undefined, b.token)).json()).toEqual({ items: [], nextOffset: null, unavailableCount: 0 });
      expect((await send("DELETE", `${base}/${first.id}`, undefined, b.token)).statusCode).toBe(200);
      expect((await send("DELETE", `${base}/unavailable`, undefined, b.token)).json()).toEqual({ removedCount: 0 });
      expect((await send("GET", base, undefined, a.token)).json()).toEqual(ordered);

      const page1 = (await send("GET", `${base}?limit=2&offset=0`, undefined, a.token)).json();
      const page2 = (await send("GET", `${base}?limit=2&offset=${page1.nextOffset}`, undefined, a.token)).json();
      expect(page1.nextOffset).toBe(2);
      expect(page2.nextOffset).toBeNull();
      expect([...page1.items, ...page2.items].map((item: { id: string }) => item.id)).toEqual(ordered);
      for (const item of [...page1.items, ...page2.items]) {
        expect(Object.keys(item).sort()).toEqual(["description", "favoritedAt", "id", "name", "sampleLine", "scenarioName", "worldName"].sort());
        expect(JSON.stringify(item)).not.toMatch(/ownerId|email|persona|rules|payload|attributes|identity/);
      }

      db.prepare("UPDATE characters SET status='draft' WHERE id=?").run(first.id);
      expect((await send("PUT", `${base}/${first.id}`, undefined, a.token)).statusCode).toBe(404);
      const hidden = (await send("GET", `${base}?limit=50&offset=0`, undefined, a.token)).json();
      expect(hidden.unavailableCount).toBe(1);
      expect(hidden.items.map((item: { id: string }) => item.id)).toEqual(ordered.filter((id) => id !== first.id));
      expect(JSON.stringify(hidden)).not.toMatch(new RegExp(`${first.id}|私有简介-甲|"status"`));
      expect((await send("GET", `${base}?limit=50&offset=0`, undefined, a.token)).json().unavailableCount).toBe(1);
      expect(db.prepare("SELECT COUNT(*) AS count FROM character_favorites WHERE user_id=? AND character_id=?").get(a.user.id, first.id)).toEqual({ count: 1 });
      expect((await send("DELETE", `${base}/unavailable`, undefined, b.token)).json()).toEqual({ removedCount: 0 });
      expect((await send("DELETE", `${base}/unavailable`, undefined, a.token)).json()).toEqual({ removedCount: 1 });
      expect((await send("DELETE", `${base}/unavailable`, undefined, a.token)).json()).toEqual({ removedCount: 0 });
      expect((await send("GET", `${base}?limit=50&offset=0`, undefined, a.token)).json().unavailableCount).toBe(0);
      expect((await send("GET", base, undefined, a.token)).json()).toEqual(ordered.filter((id) => id !== first.id));

      await send("PUT", `${base}/${second.id}`, undefined, b.token);
      db.prepare("UPDATE characters SET status='draft' WHERE id=?").run(second.id);
      expect((await send("DELETE", `${base}/${second.id}`, undefined, a.token)).statusCode).toBe(200);
      expect((await send("DELETE", `${base}/${second.id}`, undefined, a.token)).statusCode).toBe(200);
      expect((await send("GET", `${base}?limit=1&offset=0`, undefined, b.token)).json().unavailableCount).toBe(1);
      expect((await send("DELETE", `${base}/unavailable`, undefined, a.token)).json()).toEqual({ removedCount: 0 });
      expect((await send("GET", `${base}?limit=1&offset=0`, undefined, b.token)).json().unavailableCount).toBe(1);
    } finally { await app.close(); }
  });
});
