import Fastify from "fastify";
import { AppError, errorBody, log } from "@guanwo/shared";
import { openDatabase } from "./db.js";
import { AuthService } from "./modules/auth/service.js";
import { CharacterService } from "./modules/characters/service.js";
import { InstanceService } from "./modules/instances/service.js";
import { StateEngineService } from "./modules/state-engine/service.js";
import { SaveService } from "./modules/saves/service.js";
import { McpAdapter } from "./modules/mcp/adapter.js";
export function createApp(path = ":memory:") {
  const db = openDatabase(path),
    app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  const auth = new AuthService(db),
    characters = new CharacterService(db),
    instances = new InstanceService(db, characters),
    engine = new StateEngineService(db, characters, instances),
    saves = new SaveService(db, instances),
    mcp = new McpAdapter(characters, instances, engine, saves);
  const bearer = (req: any) => {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1];
    if (!token)
      throw new AppError(
        "UNAUTHORIZED",
        "缺少 Bearer 凭据",
        401,
        "请登录后携带 Authorization: Bearer token",
      );
    return token;
  };
  const user = (req: any) => auth.userForToken(bearer(req));
  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-request-id", req.id);
    const origin = process.env.CORS_ORIGIN ?? "http://localhost:5173";
    if (req.headers.origin === origin) {
      reply.header("access-control-allow-origin", origin);
      reply.header("vary", "Origin");
      reply.header(
        "access-control-allow-headers",
        "Authorization,Content-Type,Mcp-Protocol-Version",
      );
      reply.header(
        "access-control-allow-methods",
        "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      );
    }
    if (req.method === "OPTIONS") {
      reply.code(204).send();
    }
  });
  app.setErrorHandler((error, req, reply) => {
    const e =
      error instanceof AppError
        ? error
        : (error as { statusCode?: number }).statusCode === 400
          ? new AppError(
              "VALIDATION",
              "请求格式无效",
              400,
              "请检查 JSON 请求内容",
            )
          : new AppError("INTERNAL", "服务暂时不可用", 500, "请稍后重试");
    log("error", e.message, { requestId: req.id, code: e.code });
    reply.code(e.status).send(errorBody(e, req.id));
  });
  app.setNotFoundHandler((req, reply) =>
    reply
      .code(404)
      .send(
        errorBody(
          new AppError("NOT_FOUND", "接口不存在", 404, "请检查请求路径"),
          req.id,
        ),
      ),
  );
  app.get("/health", () => ({ status: "ok" }));
  app.post("/api/v1/auth/register", (req: any) =>
    auth.register(req.body?.email, req.body?.password),
  );
  app.post("/api/v1/auth/login", (req: any) =>
    auth.login(req.body?.email, req.body?.password),
  );
  app.get("/api/v1/auth/me", (req: any) => auth.sessionUser(bearer(req)));
  app.post("/api/v1/auth/logout", (req: any) => auth.logout(bearer(req)));
  app.post("/api/v1/auth/mcp-tokens", (req: any) =>
    auth.issueToken(user(req).id, req.body?.label),
  );
  app.get("/api/v1/auth/mcp-tokens", (req: any) =>
    auth.listTokens(user(req).id),
  );
  app.post("/api/v1/auth/mcp-tokens/:id/rotate", (req: any) =>
    auth.rotateToken(user(req).id, req.params.id),
  );
  app.delete("/api/v1/auth/mcp-tokens/:id", (req: any) =>
    auth.revokeToken(user(req).id, req.params.id),
  );
  app.get("/api/v1/characters/preset", () => characters.preset());
  app.get("/api/v1/discover/characters", (req: any) => characters.publicList(req.query?.q, req.query?.offset));
  app.get("/api/v1/discover/characters/:id", (req: any) => characters.publicDetail(req.params.id));
  app.get("/api/v1/me/favorites/characters", (req: any) => {
    const sessionUser = user(req);
    const query = req.query ?? {};
    const keys = Object.keys(query);
    if (keys.length === 0) return characters.favorites(sessionUser.id);
    const invalid = () => new AppError("VALIDATION", "收藏分页参数无效", 400, "请提供有效的 limit 和 offset");
    if (keys.some((key) => key !== "limit" && key !== "offset") || keys.length !== 2)
      throw invalid();
    const parse = (value: unknown, min: number, max: number) => {
      if (typeof value !== "string" || !/^[0-9]+$/.test(value)) throw invalid();
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < min || number > max) throw invalid();
      return number;
    };
    return characters.favoritePage(sessionUser.id, parse(query.limit, 1, 50), parse(query.offset, 0, 100000));
  });
  app.put("/api/v1/me/favorites/characters/:id", (req: any) => characters.favorite(user(req).id, req.params.id));
  app.delete("/api/v1/me/favorites/characters/unavailable", (req: any) => characters.removeUnavailableFavorites(user(req).id));
  app.delete("/api/v1/me/favorites/characters/:id", (req: any) => characters.unfavorite(user(req).id, req.params.id));
  app.get("/api/v1/me/relationships", (req: any) => {
    const userId = user(req).id;
    const query = req.query ?? {};
    const keys = Object.keys(query);
    const invalid = () => new AppError("VALIDATION", "关系分页参数无效", 400, "请提供有效的 limit 和 offset");
    if (keys.length !== 2 || keys.some((key) => key !== "limit" && key !== "offset")) throw invalid();
    const parse = (value: unknown, min: number, max: number) => {
      if (typeof value !== "string" || !/^[0-9]+$/.test(value)) throw invalid();
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < min || number > max) throw invalid();
      return number;
    };
    return instances.relationships(userId, parse(query.limit, 1, 50), parse(query.offset, 0, 100000));
  });
  app.get("/api/v1/characters", (req: any) => characters.list(user(req).id));
  app.post("/api/v1/characters", (req: any) =>
    characters.create(user(req).id, req.body),
  );
  app.get("/api/v1/characters/:id", (req: any) =>
    characters.get(user(req).id, req.params.id),
  );
  app.patch("/api/v1/characters/:id", (req: any) =>
    characters.update(user(req).id, req.params.id, req.body),
  );
  app.post("/api/v1/characters/:id/publish", (req: any) =>
    characters.publish(user(req).id, req.params.id),
  );
  app.get("/api/v1/characters/:id/state", (req: any) =>
    instances.get(user(req).id, req.params.id),
  );
  app.put("/api/v1/characters/:id/boundaries", (req: any) =>
    instances.setBoundaries(user(req).id, req.params.id, req.body?.boundaries),
  );
  app.get("/api/v1/characters/:id/logs", (req: any) =>
    instances.logs(user(req).id, req.params.id),
  );
  app.post("/api/v1/events", (req: any) =>
    engine.record(user(req).id, req.body),
  );
  app.post("/api/v1/events/simulate", (req: any) =>
    engine.simulate(user(req).id, req.body),
  );
  app.get("/api/v1/characters/:id/saves", (req: any) =>
    saves.list(user(req).id, req.params.id),
  );
  app.post("/api/v1/characters/:id/saves", (req: any) =>
    saves.create(user(req).id, req.params.id, req.body?.name),
  );
  app.post("/api/v1/characters/:id/saves/:saveId/restore", (req: any) =>
    saves.restore(
      user(req).id,
      req.params.id,
      req.params.saveId,
      req.body?.confirm,
    ),
  );
  app.post("/mcp", (req: any, reply) => {
    const u = user(req);
    const result = mcp.handle(u.id, req.body, req.id);
    reply.header("mcp-protocol-version", "2025-03-26");
    if (result === null) return reply.code(202).send();
    return result;
  });
  app.get("/mcp", (req: any, reply) => {
    user(req);
    return reply
      .code(405)
      .send(
        errorBody(
          new AppError(
            "VALIDATION",
            "无状态 MCP 不支持 SSE 会话",
            405,
            "请使用 POST /mcp",
          ),
          req.id,
        ),
      );
  });
  app.delete("/mcp", (req: any, reply) => {
    user(req);
    return reply.code(204).send();
  });
  app.addHook("onClose", async () => db.close());
  return { app, db };
}
