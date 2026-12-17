<div align="center">
  <img src="./docs/assets/readme-banner.svg" alt="管我一下（Virtual Avatar）" width="100%" />

  <br />
  <br />

  <p>
    <strong>面向 AI 聊天与角色扮演爱好者的关系型人设分享与共创平台</strong><br />
    按关系选人 · 自带 Key 实时试聊 · 创作工坊定制 · 10 维羁绊与成就 · MCP 跨工具同步
  </p>

  <p>
    <img src="./docs/assets/badges/node.svg" alt="Node.js 22+" />
    <img src="./docs/assets/badges/react.svg" alt="React 18" />
    <img src="./docs/assets/badges/vite.svg" alt="Vite 6" />
    <img src="./docs/assets/badges/sqlite.svg" alt="SQLite node:sqlite" />
    <img src="./docs/assets/badges/protocol.svg" alt="Protocol MCP / BYOK" />
  </p>

  <p>
    <a href="#experience">产品主线</a> ·
    <a href="#features">核心能力</a> ·
    <a href="#cards">卡池预览</a> ·
    <a href="#quickstart">快速开始</a> ·
    <a href="#mcp">MCP 接入</a> ·
    <a href="#config">配置与结构</a>
  </p>
</div>

---

<a id="experience"></a>

## ✨ 产品体验主线

> 不填枯燥参数，先从「你们是什么关系」开始挑人；聊得来，再把完整人设与持续状态带到你常用的 AI 工具。

| 01 · 按关系选人 | 02 · 试聊看合拍 | 03 · 带走完整人设 |
| :--- | :--- | :--- |
| 从相处模式、反差标签与雷点边界筛选官方与广场角色，通过 3D 全息卡面快速建立第一印象。 | 配置自己的模型 Key（BYOK）直接流式对话，实时感受语气、分寸与羁绊反馈，配置仅留本机浏览器。 | 复制完整设定、生成 6 位短码或二维码分享海报，或通过 MCP 接口让外部 AI 工具同步读取与更新状态。 |

---

<a id="features"></a>

## 🧩 核心能力

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🃏 关系型选人与全息 3D 卡面</strong><br />
      内置 <code>HoloCard</code> 全息视效卡面展示官方与投稿角色，支持分类筛选、详情查阅、6 位短码直达与广场互动。
    </td>
    <td width="50%" valign="top">
      <strong>💬 BYOK 真实流式试聊</strong><br />
      支持任意兼容 OpenAI Chat Completions 协议的接口地址、API Key 与模型名；凭据仅存在浏览器 <code>localStorage</code>，不上传服务器。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>🛠️ 创作工坊（Workshop）</strong><br />
      支持一键套模板或空白新建角色、MediaPipe 本地人像抠图、5:7 封面实时预览、自定义羁绊反应表，以及 Turnstile 人机校验与投稿发布。
    </td>
    <td width="50%" valign="top">
      <strong>💜 10 维羁绊、记忆与成就系统</strong><br />
      服务端统一驱动 10 维羁绊结算引擎、角色类型反应预设、世界时钟 / 天气上下文、私人记忆本与成就解锁，站内试聊与 MCP 通道结算一致。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>🖼️ 三模式分享海报与真实二维码</strong><br />
      支持「拆包卡片 / 票据 / 电影海报」三种视觉风格与「羁绊 / 成就」内容组合，内置真实二维码直达 <code>/app/char/:id</code>，默认开启隐私保护。
    </td>
    <td width="50%" valign="top">
      <strong>🔌 MCP 协议原生联动</strong><br />
      提供 Streamable HTTP（<code>/mcp/:userKey</code>）与旧版 SSE 兼容端点（<code>/sse/:userKey</code>），让外部 AI 客户端按短码拉取角色卡片并回写羁绊与记忆。
    </td>
  </tr>
</table>

---

<a id="cards"></a>

## 🎴 全息卡池预览

仓库内置 12 张官方全息卡角色立绘（`public/holo-pack/assets/characters/`），以下为部分默认角色卡示例：

| <img src="./public/holo-pack/assets/characters/mochi.png" alt="Mochi" width="96" /> | <img src="./public/holo-pack/assets/characters/voxel.png" alt="Voxel" width="96" /> | <img src="./public/holo-pack/assets/characters/cloudy.png" alt="Nimbus" width="96" /> | <img src="./public/holo-pack/assets/characters/blaze.png" alt="Ember" width="96" /> |
| :---: | :---: | :---: | :---: |
| **Mochi** · `他黏你` | **Voxel** · `你管他` | **Nimbus** · `嘴硬心软` | **Ember** · `强强拉扯` |
| 年下小太阳学弟 | 高冷建筑系合伙人 | 傲娇气象研究员 | 地下乐队拽哥主唱 |
| *“你别走，我就安安静静待在你旁边。”* | *“随你。你说什么，我都听。”* | *“谁等你了？我刚好路过这栋楼。”* | *“你倒是敢。行，今晚我陪你玩到底。”* |

---

<a id="quickstart"></a>

## 🚀 快速开始

### 环境要求

- **Node.js 22+**（后端直接使用内置 `node:sqlite`，零外部数据库依赖）

### 一键本地启动

```bash
npm install
npm run dev:full
```

`npm run dev:full` 会按顺序启动本地后端（`http://127.0.0.1:3001`）与 Vite 前端开发服务器（`http://localhost:5173`，自动代理 `/api`、`/mcp`、`/sse`、`/uploads`）。

### 常用脚本

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev:full` | 并发启动后端（watch）与前端开发服务器 |
| `npm run dev` | 仅启动 Vite 前端开发服务 |
| `npm run server` / `npm run server:watch` | 仅启动 / 监听重启本地后端服务 |
| `npm run build` / `npm run preview` | 构建前端生产产物至 `dist/` 并本地预览 |
| `npm run db:seed` | 初始化 SQLite 种子数据 |
| `npm run verify:bond-rules` | 校验羁绊规则与事件反应模板 |
| `npm run verify:user-bonds` | 校验前端羁绊与状态同步逻辑 |
| `npm run verify:api` | 运行后端 API 与 MCP 集成自动化校验 |

---

<a id="mcp"></a>

## 🔌 MCP 协议接入

服务端同时支持现代 Streamable HTTP 与旧版 SSE 客户端，与站内试聊共用同一套羁绊结算引擎：

- **Streamable HTTP**：`POST` / `GET` / `DELETE /mcp/:userKey`
- **旧版 SSE 兼容**：`GET /sse/:userKey`
- **角色卡片资源**：`character:///{code}`（返回完整 Markdown 人设、边界与表情包目录；**安全红线：绝不包含用户私人记忆本**）

| MCP 工具 | 用途说明 |
| :--- | :--- |
| `load_persona` | 按 6 位短码或角色 ID 加载完整人设上下文 |
| `get_persona_state` | 查询当前角色羁绊维度、世界时钟与阶段状态 |
| `update_bond_metrics` | 按对话语义或事件类型结算羁绊增量并校验偏移 |
| `save_persona_memory` | 将约定、喜好或关键事件写入用户私人记忆本 |
| `get_sticker` | 按当前情绪获取角色适配表情包 |
| `unlock_achievement` | 触发并记录互动里程碑成就 |

---

<a id="config"></a>

## ⚙️ 环境配置与目录结构

<details>
<summary><strong>展开查看前后端环境变量说明</strong></summary>

#### 前端构建变量（Vite）

| 变量 | 说明 |
| :--- | :--- |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile 站点密钥（本地开发默认使用官方测试密钥，详见 [`TURNSTILE_SETUP.md`](./TURNSTILE_SETUP.md)） |
| `VITE_PUBLIC_APP_URL` | 线上公开访问域名，用于生成跨设备可扫码直达 `/app/char/:id` 的海报二维码 |

#### 后端运行变量（Node）

| 变量 | 默认值 / 说明 |
| :--- | :--- |
| `HOST` / `PORT` | 监听地址与端口，默认 `127.0.0.1:3001` |
| `DB_PATH` / `UPLOADS_DIR` | SQLite 数据库文件路径与上传图片目录 |
| `PUBLIC_BASE_URL` | 服务端对外基准地址 |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile 服务端校验密钥（生产环境必填） |
| `SESSION_SECRET` / `ADMIN_KEY` / `ADMIN_SEED_PASSWORD` | 会话签名与管理后台鉴权配置 |
| `MAIL_MODE` / `RESEND_API_KEY` / `SMTP_HOST` | 邮件发送通道（未配置时自动回退控制台 Mock 模式） |

</details>

<details>
<summary><strong>展开查看项目目录结构与技术栈</strong></summary>

- **前端**：React 18、Vite 6、React Router 6、Tailwind CSS、Framer Motion、`@mediapipe/tasks-vision`、`qrcode`
- **后端**：Node.js 22+ 原生 HTTP 服务、内置 `node:sqlite`（WAL 模式）

```text
.
├── src/                  # React 页面、组件与前端工具（BYOK、全息卡、海报、工坊）
├── server/               # Node HTTP 路由、SQLite 数据层、10 维羁绊引擎与 MCP 传输层
├── scripts/              # 并发启动器与 API / 羁绊规则自动化校验脚本
├── public/               # 静态资源、人像分割模型资源与 12 张角色立绘
├── docs/assets/          # README 品牌视觉素材
└── TURNSTILE_SETUP.md    # Cloudflare Turnstile 人机验证配置指南
```

</details>

---

<div align="center">
  <sub>管我一下 · 自带 Key，配置留在本机浏览器 · Built with React, Vite &amp; Node.js</sub>
</div>
