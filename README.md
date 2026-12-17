# 管我一下（Virtual Avatar）

面向 AI 聊天与角色扮演爱好者的关系型人设分享与共创平台。支持按关系选人、BYOK 自带 Key 实时试聊、创作工坊定制角色、羁绊数值与成就追踪、多模式二维码海报分享，以及通过 MCP 协议将完整人设与状态接入外部 AI 工具。

## 核心功能

- **关系型选人与全息卡面**：通过 3D 全息卡片（`HoloCard`）浏览官方与广场角色，支持筛选、详情查看、6 位短码直达与社区互动。
- **BYOK 真实试聊**：支持填写任意兼容 OpenAI Chat Completions 协议的接口地址、API Key 与模型名进行流式对话；配置仅存储在浏览器 `localStorage`，不上传服务器。
- **创作工坊（Workshop）**：支持套用模板或空白新建角色、基于 MediaPipe 的本地人像抠图、5:7 封面预览、羁绊反应表配置、Turnstile 人机校验与投稿发布。
- **羁绊数值、记忆与成就系统**：内置 10 维羁绊引擎、角色反应预设、世界时钟/天气上下文、私人记忆本与成就系统，站内试聊与 MCP 通道共享统一结算逻辑。
- **三模式分享海报与真实二维码**：支持「拆包卡片 / 票据 / 电影海报」三种视觉风格与「羁绊 / 成就」内容组合，内置真实二维码直达 `/app/char/:id`，并默认开启隐私保护。
- **MCP 协议接入**：提供 Streamable HTTP（`/mcp/:userKey`）及旧版 SSE 兼容端点（`/sse/:userKey`），暴露 `character:///{code}` 角色卡片资源与状态读写工具，便于与外部 AI 客户端联动。

## 技术栈

- **前端**：React 18、Vite 6、React Router 6、Tailwind CSS、Framer Motion、`@mediapipe/tasks-vision`、`qrcode`
- **后端**：Node.js 22+ 原生 HTTP 服务、内置 `node:sqlite`（WAL 模式，零外部数据库依赖）

## 快速开始

### 环境要求

- Node.js **22+**（后端使用内置 `node:sqlite` 模块）

### 安装与本地启动

```bash
npm install
npm run dev:full
```

`npm run dev:full` 会依次拉起本地后端（默认 `http://127.0.0.1:3001`）与 Vite 前端开发服务器（默认 `http://localhost:5173`，自动代理 `/api`、`/mcp`、`/sse`、`/uploads`）。

### 常用命令

```bash
npm run dev                 # 仅启动前端开发服务
npm run server              # 仅启动后端服务
npm run server:watch        # 监听模式启动后端
npm run build               # 构建前端生产产物到 dist/
npm run preview             # 预览构建产物
npm run db:seed             # 初始化种子数据
npm run verify:bond-rules   # 校验羁绊规则
npm run verify:user-bonds   # 校验前端羁绊逻辑
npm run verify:api          # 运行后端 API 与 MCP 集成校验
```

## 环境变量

### 前端（构建时）

- `VITE_TURNSTILE_SITE_KEY`：Cloudflare Turnstile 站点密钥（开发模式默认使用官方测试密钥，详见 `TURNSTILE_SETUP.md`）
- `VITE_PUBLIC_APP_URL`：公开访问域名，用于生成跨设备可扫码直达的海报二维码链接

### 后端（运行时）

- `HOST` / `PORT`：监听地址与端口（默认 `127.0.0.1:3001`）
- `DB_PATH` / `UPLOADS_DIR`：SQLite 数据库路径与上传文件目录
- `PUBLIC_BASE_URL`：服务端对外基准地址
- `TURNSTILE_SECRET_KEY`：Cloudflare Turnstile 服务端密钥
- `SESSION_SECRET` / `ADMIN_KEY` / `ADMIN_SEED_PASSWORD`：会话与管理后台密钥配置
- `MAIL_MODE` / `RESEND_API_KEY` / `SMTP_HOST`：邮件发送配置（未配置时自动回退控制台 Mock 模式）

## MCP 接口概览

- **端点**：
  - Streamable HTTP：`POST` / `GET` / `DELETE /mcp/:userKey`
  - 旧版兼容 SSE：`GET /sse/:userKey`
- **资源模板**：`character:///{code}`（返回角色 Markdown 设定，不含私人记忆）
- **核心工具**：`load_persona`、`get_persona_state`、`update_bond_metrics`、`save_persona_memory`、`get_sticker`、`unlock_achievement`

## 目录结构

```text
.
├── src/                  # React 前端页面、组件与工具（BYOK、羁绊、海报、工坊等）
├── server/               # Node 后端路由、SQLite 数据层、羁绊引擎与 MCP 服务
├── scripts/              # 并发启动脚本与 API / 羁绊自动化校验脚本
├── public/               # 静态资源与角色立绘
└── TURNSTILE_SETUP.md    # Cloudflare Turnstile 配置说明
```
