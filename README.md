<div align="center">

<img src="./assets/logo.png" alt="Gemini Empire Logo" width="112" height="112" />

# 👑 猫猫帝国 · Gemini Empire

**Google Antigravity 原生多智能体分级协作与调度插件**

*基米奶君主（主模型）统筹全局与改写 · 小基米奶（本家 Gemini 轻量档）优先冲锋 · DS 娘大肥鱼（DeepSeek · BYOK）省额只读分流*

[中文文档](./README.md) · [English](./README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Zero Runtime Deps](https://img.shields.io/badge/Runtime%20Deps-Zero%20(Pre--bundled)-8b5cf6.svg)](#-安装方式开箱即用无需-npm-install)
[![BYOK Only](https://img.shields.io/badge/External%20API-BYOK%20Only-f59e0b.svg)](#️-重要声明byok-自备凭证与费用归属)

</div>

---

<p align="center">
  <img src="./docs/screenshots/hero-stage.png" alt="猫猫帝国三角色架构展示" width="88%" />
</p>

## ✨ 为什么需要猫猫帝国？

在使用 Google Antigravity 开发时，主智能体往往运行在旗舰高配模型（如 **Gemini 4 Neon**）上。如果让旗舰模型事无巨细地包办所有代码阅读、目录检索和批量文件分析，既浪费高配额度，也会拖慢响应节奏。

**Gemini Empire（猫猫帝国）** 提供了一套清晰、克制、可视化且可审计的多智能体分级调度工作流：

1. **优先本家 Gemini，保护旗舰额度**：日常轻量检索与常规代码阅读，优先派发 Antigravity 原生子智能体，并支持在控制面板的 **「🐾 本家小基米奶默认模型」** 下拉菜单中自由切换（**Gemini 4 Hydrogen (High)** / **Gemini 4 Hydrogen (XHigh)** / **Gemini 3.5 Flash-Lite** / **同主模型等阶如 Gemini 4 Neon**）。
2. **按需分流外部 DeepSeek（大肥鱼，即 DeepSeek 外援子智能体）**：在大批量并行扇出调研（≥ 4 项）、或开启省额模式（`eco_deepseek`）时，自动分流至 DeepSeek 执行只读分析。
3. **严守权责边界（物理只读沙箱）**：外部大肥鱼子智能体默认严格锁定 **`read_only` 只读模式**，仅负责阅读、推理并呈报结构化修改建议（“奏折”）；**最终审阅与正式代码修改永远交由主智能体或同等级高配模型把关**。
4. **原生 MCP App 可视化控制台**：零外挂端口，直接在 Antigravity 右侧边栏 / 左侧全局栏打开，内置 6 张透明 Q 版角色动态表情差分（待机 / 速读 / 写奏折 / 督战）、实时模式切换、双阵营战绩占比条与一键中止。

---

## ⚠️ 重要声明：BYOK 自备凭证与费用归属

> **请务必阅读**：
> 1. **本插件不内置、不提供任何公共或作者本人的 API Key**。仓库内无任何密钥或个人配置。
> 2. 使用本家 Gemini 子智能体（`invoke_subagent`）走您当前 Antigravity 账号自带的原生额度。
> 3. 使用外部 DeepSeek（大肥鱼）通道时，**必须由下载使用者自行填入自己的 DeepSeek API Key**（或在您本机自行配置 `claude` CLI / `dsh`），产生的所有 API 消耗与账单均**归使用者本人账号所有**。
> 4. 您在控制台填写的 API Key 会以 `0600` 权限**仅保存在您本机**的 Antigravity 插件数据目录（`${PLUGIN_DATA}/secrets.json`），**绝不会上传、绝不会写入项目仓库，且不会暴露给主模型上下文**（接口层采用 `visibility: ["app"]` 隔离，面板也仅回显脱敏掩码 `sk-****xxxx`）。

---

## 🧭 架构与分级路由原理

```mermaid
flowchart TD
    U[用户下达任务] --> M["👑 基米奶君主 (主智能体 / Neon)"]
    M --> R{router_get_status 路由判定}
    R -->|"正式修改 / 高风险审阅 (任何模式)"| M
    R -->|"日常只读 / 1~3 项常规调研 (Auto / Gemini First)"| G["🐾 小基米奶 (Antigravity 原生 flash / flash_lite)"]
    R -->|"批量扇出 ≥4 项 / Eco 省额模式 / 显式点名"| D["🐋 DS 娘大肥鱼 (DeepSeek · 严格只读)"]
    D --> D1["deepseek-api (AGY 内 HTTPS 极速直连 · BYOK)"]
    D --> D2["claude-cli (多轮自主搜库 · 三重只读沙箱)"]
    D --> D3["dsh (DeepSeek Harness CLI 无头模式)"]
    G -->|同步记账与汇报| M
    D1 & D2 & D3 -->|仅返回修改建议奏折| M
    M -->|最终审阅与落盘修改| O[交付高质量代码]
```

---

## 🖼️ 控制台预览

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/dashboard-preview.png" alt="猫猫帝国控制台界面预览" />
      <p align="center"><b>原生 MCP App 控制台</b>：三角色动态表情差分、模式一键切换与分发占比统计</p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/engines-and-security.png" alt="三栖大肥鱼引擎与安全护栏" />
      <p align="center"><b>三栖 DeepSeek 通道与安全铁律</b>：极速直连 API / Claude CLI / dsh 自由切换</p>
    </td>
  </tr>
</table>

---

## 📦 安装方式（开箱即用，无需 `npm install`）

本仓库已预构建单文件零依赖 MCP 服务端（`server/mcp-server.mjs`）与单文件控制面板（`ui/dist/dashboard.html`），**下载即用，仅需本机安装 Node.js ≥ 20**。

### 方式 1：通过 AGY Market 社区市场一键安装（推荐）
1. 在 Antigravity 中打开 **AGY Market** 侧边栏，点击顶部 **「链接添加 / Add URL」**；
2. 粘贴本仓库地址：
   ```text
   https://github.com/CU-rr-ENT/Gemini-empire
   ```
3. 通过安全预检后一键安装，无需重启 Antigravity 即可热加载生效。

也可以通过 AGY Market CLI 安装：
```bash
npx --yes github:azwosile/agy-market add https://github.com/CU-rr-ENT/Gemini-empire
```

### 方式 2：手动 `git clone` 到 Antigravity 全局插件目录
```bash
# Windows (PowerShell)
git clone https://github.com/CU-rr-ENT/Gemini-empire.git "$env:USERPROFILE\.gemini\config\plugins\gemini-empire"

# macOS / Linux
git clone https://github.com/CU-rr-ENT/Gemini-empire.git ~/.gemini/config/plugins/gemini-empire
```
Antigravity 会自动发现并加载插件，下一轮对话即可使用全部工具与侧边栏面板。

---

## 🔑 快速配置：填入您自己的 DeepSeek API（30 秒上手）

如仅使用本家 Gemini 分级协作，安装后即可直接使用；如需开启 **DS 娘大肥鱼（DeepSeek）** 分流，支持以下任一方式配置**您自己的凭证**：

### 1. 控制面板图形化填写（最简单 · 推荐）
1. 点击 Antigravity 右侧边栏 **`+`** 菜单（或左侧全局栏）打开 **「猫猫帝国控制台」**，或在对话中直接发送：`打开猫猫帝国控制面板`。
2. 点击控制台右上角 **`🔑 配置 API`**（或直接展开 **「🔑 我的 DeepSeek API 凭证 (BYOK · 仅存本机)」**）：
   - **DeepSeek API Key**：填入您自己在 [DeepSeek 开放平台](https://platform.deepseek.com/) 申请的 `sk-...` Key；
   - **API Base URL**：默认 `https://api.deepseek.com`（同时自动兼容 `https://api.deepseek.com/anthropic`）；
   - **默认模型名**：如 `deepseek-chat`、`deepseek-reasoner` 或 `deepseek-flash`。
3. 点击 **「🔐 保存我的 API 凭证并测活」**，显示绿色在线即可开始派发！

> 💡 **隔离说明**：`deepseek-api` 引擎**不会**静默读取 `~/.claude/settings.json` 等其他 CLI 工具的密钥，确保不会在您不知情时误扣其他厂商或工具的额度；统一以您在面板自行填写的 Key（或显式设置的 `DEEPSEEK_API_KEY`）为准。

### 2. 环境变量配置（适合自动化 / 无 UI 偏好）
在系统或终端环境中设置：
```bash
GEMINI_EMPIRE_DEEPSEEK_API_KEY="sk-your-own-key"
# 或标准环境变量：
DEEPSEEK_API_KEY="sk-your-own-key"
# 可选：自定义接口地址与模型
GEMINI_EMPIRE_DEEPSEEK_BASE_URL="https://api.deepseek.com"
GEMINI_EMPIRE_DEEPSEEK_MODEL="deepseek-chat"
```

### 3. 使用本地外部代理引擎（进阶可选）
在面板 **「⚙️ 帝国律法与高级配置」** 中可自由切换大肥鱼引擎：
- **`deepseek-api`（默认推荐）**：Node.js 原生 HTTPS 直连 DeepSeek，零外部依赖、1 秒级响应、100% 物理只读，支持通过 `files` 参数附带需要审阅的本地文件。
- **`claude-cli`**：若您本机已安装并配置好连接 DeepSeek 的 Claude Code CLI，可切换此引擎执行多轮自主仓库检索（内置 `--permission-mode plan` + `--tools Read,Grep,Glob` + `--disallowedTools` 三重只读封禁）。
- **`dsh`**：若您本机全局安装了 DeepSeek Harness CLI（`npm i -g @deepseek-ai/dsh`，需 Node.js ≥ 22.19），可切换此引擎通过 `dsh headless` 执行任务。

---

## 🛠️ MCP 工具与安全护栏

### 暴露给模型的工具
| 工具名 | 作用说明 |
| :--- | :--- |
| `open_router_dashboard` | 打开/刷新猫猫帝国可视化控制面板（支持 `aux_pane` 与 `global` 入口） |
| `router_get_status` | 根据任务类型、批量大小与额度压力给出路由建议 |
| `router_set_policy` | 切换路由模式（`auto` / `gemini_first` / `eco_deepseek`）、引擎与并发参数 |
| `delegate_deepseek` | 派发单个只读分析任务给大肥鱼（支持 `files` 附带只读文件与 `engine` 单次覆盖） |
| `delegate_deepseek_batch` | 多任务并行扇出批处理（带并发上限控制与单失败隔离） |
| `record_gemini_subagent` | 登记本家原生 `invoke_subagent` 战绩，纳入面板统一统计 |

### 安全设计亮点
- **受控编辑默认锁定（Fail-Closed）**：`allowControlledEdit` 默认为 `false`，任何对大肥鱼请求写权限的调用都会在策略层直接拦截。
- **凭证模型不可见**：`app_save_api_secret` / `app_clear_api_secret` 标记为 `visibility: ["app"]`，主模型永远无法读取或触碰您的 API Key。
- **损坏配置自动备份自愈**：检测到损坏的 `config.json` / `ledger.json` 时，自动备份为 `*.corrupt-<timestamp>` 再安全回退默认值，杜绝覆盖丢数据。
- **防命令注入与孤儿进程清理**：Windows 上禁止回落 `cmd.exe` shell 传参，进程超时/取消采用 `SIGTERM` → `SIGKILL` 升级强杀。

---

## 🧪 本地验证、常见排查与二次开发

### 常见报错快速排查
- **提示「尚未配置您自己的 DeepSeek API Key」**：点击控制面板右上角 **`🔑 配置 API`**，填入您本人的 Key 并点击保存测活即可（本插件不会静默读取其他 CLI 的密钥）。
- **提示「远程 API Base URL 必须使用 https://」**：为防止明文传输 API Key，非本机地址（`localhost`/`127.0.0.1` 除外）强制要求 `https://`。
- **调用 `deepseek-api` 返回 HTTP 400/404 模型不存在**：请核对所填 Base URL 与模型名是否匹配（DeepSeek 官方 OpenAI 格式常用 `https://api.deepseek.com` + `deepseek-chat` / `deepseek-reasoner`）。
- **使用本家子智能体时 Antigravity 弹出独立子会话侧边栏**：此为 Antigravity 宿主运行 `invoke_subagent` 的原生行为；若希望减少弹出，可将大批量只读调研切换至 `eco_deepseek` 模式。

### 自检与二次开发
仓库内置了无外部依赖的安全性与自检测试脚本，随时可在仓库根目录运行：

```bash
# 1. 运行 7 项安全性、防目录穿越、HTTPS 传输与自愈自检测试（无需 npm install）
node tests/security-selfcheck.mjs

# 2. 二次开发或更换 assets/avatars/*.webp 换肤后重新打包单文件产物
npm install
npm run build
```

---

## 📄 开源协议

基于 [MIT License](./LICENSE) 开源。欢迎提交 Issue 或 PR 一起完善猫猫帝国！
