import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const base = "/api/v1/me/relationships";
describe("我的关系", () => {
  it("认证与严格分页参数", async () => {
    const { app } = createApp();
    try {
      for (const authorization of [undefined, "Bearer invalid"]) {
        const r = await app.inject({ method: "GET", url: `${base}?limit=1&offset=0`, headers: authorization ? { authorization } : {} });
        expect(r.statusCode).toBe(401); expect(r.json().code).toBe("UNAUTHORIZED");
      }
      const send = (method: string, url: string, payload?: unknown, token?: string) => app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
      await send("POST", "/api/v1/auth/register", { email: "relationship-query@test.com", password: "password123" });
      const token = (await send("POST", "/api/v1/auth/login", { email: "relationship-query@test.com", password: "password123" })).json().token;
      for (const query of ["", "limit=1", "offset=0", "limit=0&offset=0", "limit=51&offset=0", "limit=1&offset=-1", "limit=1&offset=100001", "limit=1.5&offset=0", "limit=x&offset=0", "limit=1&offset=0.5", "limit=1&limit=2&offset=0", "limit=1&offset=0&offset=1", "limit=1&offset=0&userId=other"]) {
        const r = await send("GET", `${base}?${query}`, undefined, token);
        expect(r.statusCode).toBe(400); expect(r.json().code).toBe("VALIDATION");
      }
      expect((await send("GET", `${base}?limit=50&offset=100000`, undefined, token)).json()).toEqual({ items: [], nextOffset: null, unavailableCount: 0 });
    } finally { await app.close(); }
  });

  it("公开字段、净变化、只读模拟、幂等重放、隔离、稳定分页和下架计数", async () => {
    const { app, db } = createApp();
    try {
      const send = (method: string, url: string, payload?: unknown, token?: string) => app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
      const login = async (email: string) => {
        await send("POST", "/api/v1/auth/register", { email, password: "password123" });
        return (await send("POST", "/api/v1/auth/login", { email, password: "password123" })).json();
      };
      const a = await login("relationship-a@test.com"); const b = await login("relationship-b@test.com");
      const preset = (await send("GET", "/api/v1/characters/preset")).json();
      preset.attributes[0].initial = 95;
      preset.attributes[1].visible = false;
      preset.rules = [
        { id: "r1", event: "user_greeted", deltas: { trust: 10, affection: 8 }, nextStage: "friend" },
        { id: "r2", event: "user_greeted", deltas: { trust: -3, affection: 5 } },
        { id: "r3", event: "user_helped", deltas: { trust: 1 } },
        { id: "r4", event: "user_praised", deltas: { trust: 1 } },
      ];
      const create = async (name: string, publish = true) => {
        const c = (await send("POST", "/api/v1/characters", { ...preset, name }, a.token)).json();
        expect(c.id).toBeTruthy();
        if (publish) expect((await send("POST", `/api/v1/characters/${c.id}/publish`, undefined, a.token)).statusCode).toBe(200);
        return c;
      };
      const chars = [await create("甲"), await create("乙"), await create("丙")];
      const draft = await create("私有草稿", false);
      for (const c of [...chars, draft]) expect((await send("GET", `/api/v1/characters/${c.id}/state`, undefined, a.token)).statusCode).toBe(200);
      const charId = chars[0]!.id;
      const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
      const beforeCount = [count("instances"), count("state_logs")];
      const timestamp = (db.prepare("SELECT updated_at FROM instances WHERE user_id=? AND character_id=?").get(a.user.id, charId) as { updated_at: string }).updated_at;
      const payload = { characterId: charId, event: "user_greeted", source: "test", idempotencyKey: "one" };
      const simulation = (await send("POST", "/api/v1/events/simulate", payload, a.token)).json();
      expect(simulation.stageBefore).toBe("stranger"); expect(simulation.stageAfter).toBe("friend");
      expect(simulation.visibleChanges.map((x: any) => x.key)).toEqual(["trust", "energy", "comfort"]);
      expect(simulation.visibleChanges[0]).toMatchObject({ before: 95, after: 97, delta: 2 });
      expect([count("instances"), count("state_logs")]).toEqual(beforeCount);
      expect((db.prepare("SELECT updated_at FROM instances WHERE user_id=? AND character_id=?").get(a.user.id, charId) as { updated_at: string }).updated_at).toBe(timestamp);
      const first = (await send("POST", "/api/v1/events", payload, a.token)).json();
      const replay = (await send("POST", "/api/v1/events", payload, a.token)).json();
      expect(first).toMatchObject({ duplicate: false, stageBefore: "stranger", stageAfter: "friend", eventVersion: 1 });
      expect(first.eventId).toBeTruthy(); expect(first.ruleVersion).toBeTruthy();
      expect(replay).toEqual({ ...first, duplicate: true });
      expect((await send("POST", "/api/v1/events", { ...payload, event: "user_helped" }, a.token)).statusCode).toBe(409);
      const logs = (await send("GET", `/api/v1/characters/${charId}/logs`, undefined, a.token)).json();
      expect(logs[0]).toMatchObject({ stageBefore: "stranger", stageAfter: "friend", visibleChanges: first.visibleChanges });
      const oldResult = { ...first }; delete oldResult.stageBefore; delete oldResult.stageAfter; delete oldResult.visibleChanges;
      db.prepare("UPDATE events SET result=? WHERE id=?").run(JSON.stringify(oldResult), first.eventId);
      const legacyReplay = (await send("POST", "/api/v1/events", payload, a.token)).json();
      expect(legacyReplay).toMatchObject({ eventId: first.eventId, eventVersion: first.eventVersion, ruleVersion: first.ruleVersion, duplicate: true });
      expect(legacyReplay.visibleChanges).toBeUndefined();
      expect((await send("PUT", `/api/v1/characters/${charId}/boundaries`, { boundaries: ["user_insulted"] }, a.token)).statusCode).toBe(200);
      const boundaryLog = (await send("GET", `/api/v1/characters/${charId}/logs`, undefined, a.token)).json().find((r: any) => r.kind === "boundary");
      expect(boundaryLog.visibleChanges).toBeUndefined();
      expect((await send("POST", "/api/v1/events/simulate", payload, b.token)).statusCode).toBe(200);
      expect((db.prepare("SELECT COUNT(*) AS n FROM instances WHERE user_id=?").get(b.user.id) as { n: number }).n).toBe(0);
      expect((await send("GET", `${base}?limit=2&offset=0`, undefined, b.token)).json()).toEqual({ items: [], nextOffset: null, unavailableCount: 0 });
      const bState = (await send("GET", `/api/v1/characters/${charId}/state`, undefined, b.token)).json();
      expect(bState.state.values.trust).toBe(95);
      expect((await send("GET", `/api/v1/characters/${charId}/logs`, undefined, b.token)).json()).toEqual([]);
      expect((await send("GET", `/api/v1/characters/${charId}/saves`, undefined, b.token)).json()).toEqual([]);
      expect((await send("GET", `${base}?limit=2&offset=0`, undefined, b.token)).json().items).toHaveLength(1);
      for (const suffix of ["state", "logs", "saves"]) {
        const r = await send("GET", `/api/v1/characters/${draft.id}/${suffix}`, undefined, b.token);
        expect(r.statusCode).toBe(404);
      }
      expect((await send("PUT", `/api/v1/characters/${draft.id}/boundaries`, { boundaries: [] }, b.token)).statusCode).toBe(404);
      expect((await send("POST", "/api/v1/events", { ...payload, characterId: draft.id }, b.token)).statusCode).toBe(404);
      db.prepare("UPDATE instances SET updated_at=? WHERE user_id=? AND character_id IN (?,?,?)").run("2026-01-01T00:00:00.000Z", a.user.id, ...chars.map((c) => c.id));
      const expected = (db.prepare("SELECT id FROM instances WHERE user_id=? AND character_id IN (?,?,?) ORDER BY id DESC").all(a.user.id, ...chars.map((c) => c.id)) as { id: string }[]).map((r) => r.id);
      const p1 = (await send("GET", `${base}?limit=2&offset=0`, undefined, a.token)).json();
      const p2 = (await send("GET", `${base}?limit=2&offset=2`, undefined, a.token)).json();
      expect(p1.nextOffset).toBe(2); expect(p2.nextOffset).toBeNull();
      expect([...p1.items, ...p2.items].map((x: any) => x.instanceId)).toEqual(expected);
      expect(p1.unavailableCount).toBe(1);
      for (const item of [...p1.items, ...p2.items]) {
        expect(Object.keys(item).sort()).toEqual(["instanceId", "characterId", "characterName", "characterDescription", "worldName", "scenarioName", "stage", "attributes", "recentInteraction", "updatedAt"].sort());
        expect(item.attributes.map((x: any) => x.key)).toEqual(["trust", "energy", "comfort"]);
        expect(JSON.stringify(item)).not.toMatch(/ownerId|persona|rules|boundaries|affection|email/);
      }
      db.prepare("UPDATE characters SET status='draft' WHERE id=?").run(charId);
      const hidden = (await send("GET", `${base}?limit=50&offset=0`, undefined, a.token)).json();
      expect(hidden.unavailableCount).toBe(2);
      expect(JSON.stringify(hidden)).not.toContain(charId);
      expect(JSON.stringify(hidden)).not.toContain(draft.id);
    } finally { await app.close(); }
  });
});
