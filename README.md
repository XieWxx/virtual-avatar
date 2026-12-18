# 管我一下 · 第一版验证版

面向角色创作者的移动优先 H5 / PWA。可创作轻剧情陪伴型角色，通过服务端情感规则引擎验证事件、状态、存档与 MCP 接入。当前版本用于验证链路可行性和稳定性。

## 目录

- `apps/web`：React + TypeScript + Vite 创作者工作台、向导、运行与验证中心。
- `apps/api`：Fastify REST / MCP 服务与 SQLite 持久化。
- `packages/domain`：角色、实例、事件等领域类型与校验。
- `packages/rules`：情感规则裁决与默认角色模板。
- `packages/protocol`：协议版本、OpenAPI 草案及 MCP 工具定义。
- `packages/shared`：统一错误、日志和版本常量。

## 本地启动

要求 Node 22+、pnpm 11+。复制 `.env.example` 为 `.env`，然后在仓库根目录运行：

```sh
pnpm install
pnpm dev
```

`pnpm dev` 同时启动 API (`http://localhost:3001`) 与 Web (`http://localhost:5173`)。也可分别使用 `pnpm dev:api` 和 `pnpm dev:web`。Vite 将 `/api` 与 `/mcp` 代理到本地 API。安装为 PWA 需要浏览器支持；离线时 UI 显示提示，服务器写操作需要在线。

`.env.example` 中 `PORT` 控制 API 端口，`DATABASE_PATH` 指定 SQLite 文件，`CORS_ORIGIN` 指定允许的前端来源，`LOG_LEVEL` 控制日志级别。`AUTH_TOKEN_SECRET` 为未来签名策略预留；当前会话与个人访问 Token 使用随机值并在数据库中只存哈希。开发使用默认配置即可；生产部署需 HTTPS、持久化数据库及受控来源。

## 构建与测试

```sh
pnpm build
pnpm typecheck
pnpm test
```

以上覆盖共享包、API 和 Web；前端测试使用 Vitest、Testing Library 与 jsdom。

## 接口与协议

REST v1 位于 `/api/v1`；注册、登录和预设可匿名访问，其余需要 `Authorization: Bearer <session token>`。主路径为 `/auth/register`、`/auth/login`、`/auth/me`、`/characters`、`/characters/:id/state`、`/events`、`/events/simulate`、`/characters/:id/saves`。状态写入必须通过 `/events` 进入规则引擎。统一错误结构为 `code`、`message`、`recoveryHint`、`requestId`。完整路径与版本见 `文档/架构/架构与协议说明.md`，机器可读草案在 `packages/protocol/openapi.yaml`。

MCP 为无状态 Streamable HTTP `POST /mcp`，协议版本 `2025-03-26`；支持 `initialize`、`tools/list`、`tools/call`，使用 Bearer 会话或个人访问 Token。首个验证客户端为 **ChatGPT Web 自定义远程 MCP**：部署公开可达的 HTTPS `/mcp`，在 ChatGPT Web 自定义连接设置中填入端点与页面签发的个人访问 Token，再验证 `tools/list`、`load_user_state` 和 `record_event`。具体客户端鉴权能力需以实际接入界面为准。Token 明文仅在签发或轮换时显示。不要假设一般移动 App 都支持自定义远程 MCP。
