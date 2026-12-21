<div align="center">

# Baker AI Chat

**面向《明日方舟：终末地》世界观的 AI 角色对话客户端**

React 19 · TypeScript · Vite 7 · Zustand · Tauri 2

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app/)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)

[在线体验](https://chat.peilika.beer) · [许可证](./LICENSE)

</div>

> **非官方同人项目**：Baker AI Chat 是非营利粉丝作品，与上海鹰角网络科技有限公司及其关联公司无关。《明日方舟》《明日方舟：终末地》及其角色、美术、设定等知识产权归相应权利人所有。本项目不包含、也不代表任何官方内容。

## 目录

- [项目简介](#项目简介)
- [功能特性](#功能特性)
- [技术架构](#技术架构)
- [快速开始](#快速开始)
- [运行配置](#运行配置)
- [原生客户端](#原生客户端)
- [项目结构](#项目结构)
- [数据与安全](#数据与安全)
- [开发与测试](#开发与测试)
- [常见问题](#常见问题)
- [许可与声明](#许可与声明)

## 项目简介

**Baker AI Chat**（应用显示名 **Baker AI 5**）是一个以《明日方舟：终末地》世界观为背景的 AI 角色聊天客户端，当前版本为 **v5.0.1**。它提供角色会话、多角色群聊、流式回复、可切换的提示词版本、可选长期记忆、本地数据管理与聊天截图导出等能力。

客户端坚持 **local-first**：会话、设置与记忆默认保存在当前设备的本地存储中；只有在你配置并主动使用相应线路时，聊天内容才发送到你选择的服务。你可以连接兼容的内置线路，也可以直接配置 OpenAI 风格的 API 与模型，无需使用本项目的后端。

本仓库仅包含客户端源代码：

- React 19 + TypeScript 的 Web 前端；
- Tauri 2 桌面/移动端原生壳（Rust、Windows 安装配置与 Android 工程）；
- 前端静态资源、运行时提示词资源及测试用例。

仓库**不包含** Baker 服务端实现、模型权重、数据库、部署脚本、生产凭据、签名证书或预编译安装包。应用商店式的一键安装包不在仓库中发布，请按下文说明自行构建。

> **项目状态：活跃开发中。** 当前主分支面向 v5 迭代，接口、提示词和本地数据结构可能继续调整。升级或重装前，建议先在应用内导出数据备份。

## 功能特性

### 角色与会话

- 内置 **39 份角色与管理员提示词**、**40 张头像资源**（含管理员的男/女两套头像），以及 37 个表情资源。
- 每个角色可拥有多个独立子对话，支持新建、切换、重命名、搜索、置顶/排序以及多选删除等会话管理操作。
- 每个子对话独立保存角色设定、聊天上下文、模型绑定和记忆状态；支持从旧版本地数据迁移。
- 角色卡支持鼠标右键和触屏长按菜单，桌面与窄屏布局均有对应的交互方式。

### 对话体验

- 支持流式输出、停止生成、继续对话、重新生成、失败提示与重试。
- 等待一个角色回复时，可以切换到其他角色继续聊天；不同会话的状态互不阻塞。
- 支持文本与结构化 JSON 两套回复格式。JSON 模式会校验回复，将动作神态与对白分开，并按消息段落分拍显示；无效输出会给出提示并自动重试（有次数限制）。
- 输入栏支持表情、图片（PNG / WebP / JPEG）、`@` 成员提及、可选推荐回复与消息发送快捷键。
- 消息支持复制、删除、单条/整轮操作、重新生成，以及右键或长按操作菜单。
- 支持将所选消息或全部消息导出为聊天截图，可导出 PNG 或多页 ZIP；导出过程不依赖服务端渲染。
- 可开启时间感知：客户端从配置的线路读取服务器时间，并以本地时区呈现月、日、时、分；接口不可用时本轮自动省略时间。

### 群聊

- 支持创建多人群聊、编辑群名称与成员、设置成员身份（参与或旁观）及发言权重。
- 支持指定成员发言、逐轮推进与连续对话；连续生成可按暂停按钮终止。
- 群成员拥有各自独立的角色提示词，群聊历史、上下文与记忆按群隔离。
- 群聊运行中可使用「下一句」「依次推进一轮」等控制，避免无限自动发言。

### 模型与提示词

- 支持 **内置线路**（主线路 / 备用线路）与 **自定义 API**。自定义 API 使用 OpenAI 风格的聊天、模型列表和嵌入接口；可填写 `https://HOST/v1`，也可填写完整的 `/chat/completions` 或 `/models` 地址。
- 可分别配置聊天模型、整理/反思模型与向量嵌入模型；模型地址、密钥与上下文参数在设置页管理。
- 可在设置页切换提示词版本与输出模式（文本 / JSON），查看并编辑角色提示词，以及调整输出风格、动作神态、流式显示、上下文压缩等选项。
- 内置线路提供启动公告与客户端版本提示等可选集成；公告 Markdown 经安全渲染，不执行原始 HTML。
- 角色头像、表情、界面素材与提示词都随前端打包，不依赖远程素材 CDN。

### 长期记忆

> **来源声明**：本项目的长期记忆系统（`src/features/memory/`）主要参照并仿制自 **[LivingMemory · AstrBot 长期记忆插件](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory)**。其原子记忆模型、衰减与生命周期规则、画像更新、反思分段和整合流程等对应上游实现，并针对本客户端以 TypeScript 简化改写。原项目由 lxfight-s-Astrbot-Plugins 维护并采用 AGPL-3.0，感谢原作者的公开工作。相关许可说明见[许可与声明](#许可与声明)。

- 在自定义 API 模式下可选启用本地长期记忆；**长期记忆默认关闭**，启用后会产生额外的整理或向量请求，可能产生模型费用。
- 支持对话反思、剧情压缩、管理员/干员画像、事实与偏好原子、关系与事件、历史回溯、内容纠正及人工编辑。
- 结合本地中文 BM25 与可选向量嵌入进行混合检索；嵌入服务支持 OpenAI 风格 `/embeddings`，也可使用兼容内置线路的服务端向量能力。
- 记忆按子对话隔离，可单独备份、恢复、迁移、固定、确认、遗忘与删除；记忆数据的导入导出不包含 API Key。

### 数据与同步

- 浏览器端使用 IndexedDB（Dexie）；Windows、Android 的 Tauri 客户端使用 SQLite 持久化。两种后端保持一致的业务数据模型。
- 支持 JSON / ZIP 数据归档的导入与导出；合并模式按内容去重，覆盖模式会替换当前客户端的对话、消息与上下文。
- 接入兼容的内置服务后，可按账号/设备进行历史补齐、手动上传、取件码认领与旧数据同步；上传前会单独确认。
- 提供本机数据清理、重置设置和设备凭证管理。危险操作仅作用于当前客户端，云端数据是否恢复取决于你之后是否再次同步。

### 跨平台界面

- 响应式适配桌面与手机布局，包含移动端安全区、可视视口、软键盘收放、长按菜单与横竖屏切换处理。
- Windows 构建使用 Tauri 2 与 NSIS 配置；Android 工程包含本项目的原生文件保存、QQ 群跳转和角色消息系统通知桥接。
- Android 通知可在设置中开关并调整通知间隔，首次使用需授予系统通知权限。

## 技术架构

Baker AI Chat 将界面、业务状态、数据持久化与网络传输分层。Web 与原生端共享同一套 React 应用，差异集中在平台适配层。

```mermaid
flowchart TB
    subgraph Client["客户端（同一套前端）"]
        UI["React 视图层<br/>组件、样式、响应式布局"]
        State["Zustand 状态与领域逻辑<br/>会话、群聊、提示词、记忆"]
        Platform["平台适配层<br/>Web / Tauri"]
        WebDB[("IndexedDB<br/>Dexie")]
        SQLite[("SQLite<br/>rusqlite")]
        UI --> State
        State --> Platform
        Platform --> WebDB
        Platform --> SQLite
    end

    State -->|"内置线路：REST / SSE 流"| Builtin["兼容的 Baker 服务"]
    State -->|"自定义 API：Chat / Embeddings"| Custom["OpenAI 风格模型接口"]
```

**消息发送链路（简）**

1. `src/store.ts` 管理会话状态，`src/domain.ts` 定义消息、配置与数据模型。
2. `src/features/memory/recall.ts` 在启用记忆时整理并检索上下文；`src/features/prompts/` 组装系统提示词与输出规则。
3. `src/api.ts` 与 `src/stream.ts` 发起请求、解析 SSE 流；原生端通过 Rust 的 `http` 命令发送网络请求，绕开 WebView CORS 限制并保持流式传输。
4. 回复经解析、校验和分段后写入 Zustand 与本地存储；`src/storage.ts` 在 Web 上使用 Dexie，在 Tauri 上通过命令写入 SQLite。Rust 端还会对归档恢复执行事务和备份。

**主要技术选型**

| 层次 | 技术 |
| --- | --- |
| 界面 | React 19、TypeScript 5.9（`strict`）、Sass/SCSS、Lucide React、Radix Dialog、TanStack Virtual、`@endfield-ui/react` |
| 状态与校验 | Zustand 5、Zod 4 |
| Web 构建 | Vite 7、pnpm 11.12（`packageManager` 锁定） |
| 本地数据 | Dexie 4 / IndexedDB；rusqlite 0.37 / SQLite（原生端） |
| 原生壳 | Tauri 2、Rust 2021、Tokio、Reqwest（rustls）、Serde JSON |
| 数据处理 | `fflate`（ZIP）、`html-to-image`（截图导出） |
| 质量工具 | ESLint 9、Vitest 4 |

## 快速开始

### 环境要求

- **Node.js**：20.19+ 或 22.12+（Vite 7 的要求），推荐当前 LTS。
- **pnpm**：11.12.0（已写入 `packageManager` 字段；可通过 Corepack 启用）。
- 可访问 GitHub / npm 的网络，以及你计划使用的模型或后端服务。

首次拉取仓库后执行：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

开发服务器固定监听 `http://127.0.0.1:5173`。选择角色后展开子对话即可开始输入。

### 生产构建（Web）

```bash
pnpm build        # TypeScript 类型检查 + Vite 生产构建
pnpm preview      # 预览 dist/ 构建产物
```

构建结果在 `dist/`。该目录是纯静态站点，Vite 使用相对基准路径 `./`，可以部署到站点根路径或子路径。若使用内置线路，请让部署环境将 `/v1` 反向代理到兼容后端；若使用自定义 API，客户端会直接请求你填写的接口。

> 本仓库不随附后端程序。纯浏览器部署且未设置 `VITE_BAKER_DEFAULT_ORIGIN` 时，主线路使用页面同源地址；Tauri 客户端没有同源页面，需要先在设置中选择主线路/备用线路地址，或切换到自定义 API，或在构建时提供线路环境变量。

## 运行配置

### 构建期环境变量

以下变量在 `pnpm build` / `pnpm dev` 时读取，写入前端包。敏感凭据**不要**写入 `VITE_*` 环境变量，因为它们会出现在构建产物中。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `VITE_BAKER_DEFAULT_ORIGIN` | 空 | 内置主线路的服务根地址。Web 端为空时使用页面同源；Tauri 端需显式配置或使用自定义 API。末尾斜杠和 `/v1` 会被规范化。 |
| `VITE_BAKER_BACKUP_ORIGIN` | 空 | 备用线路的服务根地址，设置中切换到备用线路时使用。 |
| `VITE_BAKER_TIME_URL` | 当前线路的 `/v1/meta` | 返回包含 `server_time` 字段的时间接口。用于时间感知。 |

PowerShell 示例：

```powershell
$env:VITE_BAKER_DEFAULT_ORIGIN = "https://your-backend.example.com"
$env:VITE_BAKER_BACKUP_ORIGIN = "https://backup.example.com"
$env:VITE_BAKER_TIME_URL = "https://your-backend.example.com/v1/meta"
pnpm build
```

POSIX shell 示例：

```bash
VITE_BAKER_DEFAULT_ORIGIN="https://your-backend.example.com" pnpm build
```

### 应用内设置

- **内置线路**：在设置中选择主线路或备用线路，并填写服务地址；账号登录、设备凭证、历史同步等功能是否可用取决于该后端的部署。
- **自定义 API**：填入服务地址（例如 `https://api.example.com/v1`）、API Key 和模型名称。可分别设置聊天、记忆整理与向量嵌入使用的服务；模型列表和连接测试在设置页内完成。
- **模型参数**：温度、最大输出 Token、上下文窗口、输出风格、思考内容显示、流式显示、消息间隔与提示词版本均可在设置页调整。具体选项随版本变化，以实际界面为准。
- **凭证保存**：自定义 API Key、账号设备凭证存放在当前浏览器 / WebView 的本机存储（`localStorage`）中，**未加密**，不会写入聊天归档或随云同步上传。清理站点数据或重置设置会清除这些凭证。请勿在公用设备上保存密钥。
- **自定义地址**：HTTP 与 HTTPS 均可，纯 HTTP 可能受浏览器混合内容策略限制；生产环境建议使用 HTTPS。客户端允许填写带 `/v1` 的基址，或直接填写 `/chat/completions`、`/models` 完整地址。

## 原生客户端

原生端复用 Web 前端的同一份 `src/` 与 `public/`，在 `src-tauri/` 中提供 Rust 壳、SQLite、网络通道以及平台工程。构建原生端前，请先完成 `pnpm install --frozen-lockfile`，并安装 Rust stable 与 Tauri 2 所需平台工具。

### Windows

需要 Visual Studio（含 C++ 桌面开发工具）、WebView2 Runtime、Rust stable。具体依赖以 [Tauri 2 官方前置要求](https://v2.tauri.app/start/prerequisites/) 为准。

```powershell
pnpm tauri dev
pnpm tauri build
```

Tauri 的平台配置会生成各自的构建中间目录；Windows 平台配置将前端产物写入被 `.gitignore` 忽略的 `.audit/windows-dist`，并使用 `src-tauri/icons/perlica-transparent.*` 作为应用与安装器图标。默认安装包为 NSIS。

### Android

需要 Android Studio 或 Android SDK、NDK、兼容的 JDK，并设置 `ANDROID_HOME`、`NDK_HOME`、`JAVA_HOME` 等环境变量；其余步骤参考 [Tauri 2 Android 指南](https://v2.tauri.app/start/prerequisites/#android)。

```powershell
pnpm tauri android dev
pnpm tauri android build
```

本仓库保留了包含项目定制代码的 `src-tauri/gen/android/` 工程，其中 `MainActivity.kt`、`ReplyService.kt` 等实现 Android 端文件保存、通知与外部跳转，**不要删除或用 `tauri android init` 覆盖**。Gradle 缓存、构建目录、签名配置与生成的前端资源不会提交。Android 打包需要自备签名密钥，仓库不包含任何密钥或证书。

### 原生端环境说明

Windows/Android 平台配置中的前端中间产物分别位于 `.audit/windows-dist` 和 `.audit/android-dist`，这些目录仅是本机构建缓存，不随仓库发布。普通 `pnpm build` 的 Web 产物始终位于 `dist/`。首次在 Android Studio 中打开工程或切换 SDK 版本时，Gradle 可能需要联网下载依赖。

## 项目结构

```text
.
├── README.md                  # 项目说明
├── LICENSE                    # GNU AGPL-3.0 许可证
├── NOTICE                     # 修改声明与 LivingMemory 来源说明
├── index.html                 # Vite HTML 入口与启动屏骨架
├── package.json               # 前端依赖与脚本
├── pnpm-lock.yaml             # 依赖锁定
├── vite.config.ts             # Vite 构建、开发服务器与样式处理
├── tsconfig.json / eslint.config.js
├── public/                    # 直接复制的静态资源
│   ├── avatars/               # 角色头像
│   ├── emojis/                # 表情
│   ├── materials/             # 界面素材
│   ├── splash/                # 开屏背景与角色立绘
│   ├── fonts/                 # 界面字体
│   ├── boot.css / boot.js     # 启动屏
│   └── favicon-*.webp
├── src/
│   ├── main.tsx / Chat.tsx / Panels.tsx
│   ├── api.ts / stream.ts     # API 请求、SSE 流解析
│   ├── store.ts / domain.ts   # 状态、领域模型与默认配置
│   ├── storage.ts / archive.ts / sync.ts
│   ├── features/
│   │   ├── chat/              # 消息、输入、菜单与截图导出
│   │   ├── characters/        # 角色卡、分组与操作
│   │   ├── group-chat/        # 建群、权重与发言控制
│   │   ├── memory/            # 长期记忆、检索、提示词与任务
│   │   ├── prompts/           # 提示词、角色稿与输出规则
│   │   ├── settings/          # 设置、模型连接、数据工具、关于
│   │   └── announcements/     # 启动公告与客户端版本提示
│   ├── platform/              # 浏览器与原生端平台适配
│   └── shared/ui/             # 共享 UI 组件
├── src-tauri/
│   ├── src/                   # Rust 入口、SQLite、HTTP 通道
│   ├── gen/android/           # Android 工程与 Kotlin 定制代码
│   ├── icons/                 # 应用图标
│   ├── Cargo.toml / Cargo.lock
│   └── tauri*.conf.json       # 通用、Windows、Android 平台配置
└── tests/                     # Vitest 单元测试
```

> **关于 `.md` 文件**：除本 README 外，`src/features/prompts/characters/*.md`、`src/features/prompts/v2-rules/*.txt` 以及 `src/features/memory/prompts/*.md` 是程序运行时读取并打包的提示词资源，不是开发文档。它们属于功能代码的一部分，删除会导致角色设定或记忆整理失效。

## 数据与安全

- **本地优先**：对话与设置保存在本机，不会自动上传到本项目作者的服务器。使用内置线路时，聊天请求会发送到你配置的后端；使用自定义 API 时，请求会发送到对应模型服务。
- **API Key**：自定义 API Key 仅保存在当前设备的 `localStorage`，不进入 Git 仓库，不随聊天归档或云同步上传。由于浏览器本地存储不是安全密钥库，请使用独立、限额的密钥并定期轮换；不要在生产环境中共享设备配置文件。
- **设备凭证**：内置线路登录后的设备凭证同样保存在本机；退出登录、清理站点数据或重置设置会移除本地凭证。
- **归档**：导入 JSON/ZIP 前请确认来源可信。合并操作会跳过内容一致的会话；覆盖操作会替换当前客户端的本机对话、消息与上下文，且未必立即同步到云端。
- **安全边界**：本仓库只包含客户端代码，**不包含任何生产 API Key、数据库密码、签名证书或服务器私钥**。`.env*`、`.signing/`、`*.p12`、`*.keystore`、`*.jks`、`node_modules/`、`dist/`、`releases/`、`.audit/`、`src-tauri/target*` 与生成的 Android 构建产物均被忽略。
- **上报问题**：提交 Issue 或日志前，请删除 API Key、Bearer Token、设备标识、账号信息和私密对话内容。不要将密钥粘贴到公开 Issue 中。

## 开发与测试

```bash
pnpm lint
pnpm test
pnpm build
```

- `pnpm lint`：使用 ESLint 检查 `src/`、`tests/` 等 TypeScript/TSX 代码。
- `pnpm test`：运行 Vitest 单元测试，覆盖流解析、群聊调度、群聊工具函数、消息布局、凭证、客户端版本、公告 Markdown 与原生 HTTP 适配等。
- `pnpm build`：先执行 `tsc --noEmit`，再由 Vite 生成 `dist/`。

原生 Rust 单元测试：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

当前自动化测试覆盖仍在随 v5 迭代补充。测试中不要写入真实凭证、私有服务器地址或本机用户目录。

## 常见问题

**Q：为什么仓库里没有后端？可以单独运行吗？**

可以。Web 前端只需要 Node.js 与 pnpm 即可开发、构建；聊天时连接兼容后端或自定义 API。本仓库不包含 Baker 后端源码与数据，也不会替你部署服务。

**Q：为什么 Tauri 客户端首次打开没有内容或无法登录？**

Tauri 没有 Web 的同源后端。请在设置中选择主线路/备用线路并填写服务地址，或切换到自定义 API 并填写模型接口、密钥与模型名。仅构建时必填的站点地址见[运行配置](#运行配置)。

**Q：API Key 会随聊天记录或云同步上传吗？**

不会。Key 只保存在本机浏览器 / WebView 的 `localStorage` 中，归档和同步均不包含它；但它会随你所发起的请求发送到对应的模型或后端服务，请使用可信服务并保护设备。

**Q：AGPL-3.0 对部署或分发有什么要求？**

本项目采用 **GNU Affero General Public License v3.0（AGPL-3.0）**。分发修改后的版本时，需要按许可证提供完整的对应源码并保留原有声明；如果你修改了本程序，并让他人通过网络与它交互，还需要按许可证第 13 条向这些用户提供对应源码。完整条款以仓库根目录的 [LICENSE](./LICENSE) 为准，本说明不构成法律意见。

**Q：为什么没有 Releases 或 APK/EXE 下载？**

本仓库只维护客户端源码及构建配置，不在此发布预编译安装包或创建 Release。请按[快速开始](#快速开始)或[原生客户端](#原生客户端)自行构建；正式签名与分发所需的证书、凭据由使用者自备。

## 许可与声明

### 代码许可证

除另有说明外，本仓库中由项目作者创作的代码与文档采用 **GNU Affero General Public License v3.0（AGPL-3.0）**，SPDX 标识为 `AGPL-3.0-only`。你可以在遵守许可证条款的前提下使用、复制、修改、合并、发布、分发、再许可及销售本作品；分发修改后的版本时，必须按 AGPL-3.0 提供对应源码并保留许可证声明；若修改后的版本通过网络向用户提供服务，还须按第 13 条向这些用户提供对应源码。完整条款以根目录 [LICENSE](./LICENSE) 的英文原文为准。

AGPL-3.0 是 OSI 认可的开源许可证，也是 FSF 认可的自由软件许可证，属于强著佐权许可。本说明不构成法律意见。

**长期记忆系统来源与修改声明**：`src/features/memory/` 的长期记忆实现参照、移植并改写自 [LivingMemory](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory)。上游项目同样采用 **GNU Affero General Public License v3.0（AGPL-3.0）**，完整条款见其 [LICENSE](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory/blob/master/LICENSE)。本仓库于 2026 年 12 月基于上游公开实现进行了修改：将其改写为 TypeScript 客户端实现，以统一的 `Fact` 模型整理原子记忆、画像与记忆文档，重写提示词，并裁剪了部分上游能力。修改声明与许可信息同时见根目录 [NOTICE](./NOTICE)。若你是上游权利人并认为需要调整署名或授权方式，请通过仓库 Issue 联系维护者处理。

### 同人内容与第三方资源

本许可证仅适用于项目作者有权许可的部分，**不适用于**《明日方舟》《明日方舟：终末地》及其角色、名称、设定、美术、UI 素材、表情、立绘等第三方知识产权。相关资源仅用于非营利同人展示与交流，权利归上海鹰角网络科技有限公司及各自权利人所有。

`public/fonts/` 中的 HarmonyOS Sans 字体受其原授权条款约束；第三方 npm / Cargo 依赖及各自附带资源受对应项目许可证约束。若你是权利人并认为仓库中的某项内容侵犯了你的权益，请通过仓库 Issue 联系维护者处理。

### 致谢

- 感谢上海鹰角网络科技有限公司创作《明日方舟：终末地》及其世界观与角色。
- 感谢 [LivingMemory](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory) 原作者对长期记忆系统的设计、数据模型与实现贡献。
- 感谢 React、Vite、Tauri、Rust、Zustand、Dexie、Zod、Vitest 等开源项目及其贡献者。

---

<p align="center"><sub>Baker AI Chat · 为热爱而构建的同人作品</sub></p>
